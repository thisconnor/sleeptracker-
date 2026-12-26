// run.mjs - the whole back end. GitHub runs it on a schedule:
// Google Health -> merge -> encrypt -> two files in DATA_DIR.
// Logs never contain sleep data, because logs of a public repo are public.

import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { computeAll, widgetSummary } from '../js/compute.js';
import { mergeSync, rowToJSON, rowFromJSON } from '../js/store.js';
import { seal, open } from '../js/vault.js';
import { fetchSleep, SyncError } from './google.mjs';

const DAY = 86400000;
const readJSON = async (path) => {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

// Nights typed in from RISE, one per line: wake date, bed-wake, then
// optionally time asleep and "+" naps that day (RISE keeps no nap times).
//   2026-12-24 01:30-09:05 7:10 +1:05
export function parseSeeds(text) {
  const rows = [];
  for (const line of String(text ?? '').split(/[\n;]+/).map((l) => l.trim()).filter(Boolean)) {
    const m = /^(\d{4})-(\d\d)-(\d\d)\s+(\d{1,2}):(\d\d)\s*-\s*(\d{1,2}):(\d\d)(?:\s+(\d{1,2}):(\d\d))?(?:\s+\+(\d{1,2}):(\d\d))?$/.exec(line);
    if (!m) throw new Error('SEED_NIGHTS has a line that is not "YYYY-MM-DD HH:MM-HH:MM [H:MM] [+H:MM]".');
    const [y, mo, d, h1, m1, h2, m2] = m.slice(1, 8).map(Number);
    const end = new Date(y, mo - 1, d, h2, m2);
    let start = new Date(y, mo - 1, d, h1, m1);
    if (start >= end) start = new Date(y, mo - 1, d - 1, h1, m1);
    const span = (end - start) / 60000;
    const asleep = m[8] != null ? Number(m[8]) * 60 + Number(m[9]) : span;
    const naps = m[10] != null ? Number(m[10]) * 60 + Number(m[11]) : 0;
    rows.push({
      id: `seed-${m[1]}${m[2]}${m[3]}`, start, end, kind: 'sleep',
      asleepMin: Math.round(Math.min(asleep, span) + naps), inBedMin: null, stages: null,
      source: 'seed', localDate: `${m[1]}-${m[2]}-${m[3]}`,
    });
  }
  return rows;
}

const strip = ({ at, ...rest }) => JSON.stringify(rest);

export async function runSync({ dir, settings, env, now = new Date(), fetchImpl = fetchSleep, log = console.log }) {
  await mkdir(dir, { recursive: true });
  const nightsPath = join(dir, 'nights.json');
  const widgetPath = join(dir, 'widget.json');
  const box = await readJSON(nightsPath);
  const prevWidget = await readJSON(widgetPath);
  // A wrong key throws here, before anything is written over.
  const existing = box ? (await open(box, env.SLEEP_KEY)).rows.map(rowFromJSON) : [];

  const hasFitbit = existing.some((r) => r.source === 'fitbit');
  const since = new Date(now.getTime() - (hasFitbit ? 14 : 120) * DAY);
  let rows = existing;
  let failure = null;
  try {
    const incoming = await fetchImpl({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      refreshToken: env.GOOGLE_REFRESH_TOKEN,
    }, since);
    rows = mergeSync(existing, incoming, since, env.SEED_NIGHTS ? parseSeeds(env.SEED_NIGHTS) : null);
    log(`Google answered with ${incoming.length} sleep records.`);
  } catch (err) {
    if (!(err instanceof SyncError)) throw err;
    failure = err;
    log(`Sync problem (${err.kind}): ${err.message}`);
  }

  const before = JSON.stringify(existing.map(rowToJSON));
  const after = JSON.stringify(rows.map(rowToJSON));
  let changed = false;
  if (!box || before !== after) {
    await writeFile(nightsPath, JSON.stringify(await seal({ rows: rows.map(rowToJSON) }, env.SLEEP_KEY)));
    changed = true;
  }

  const fails = failure ? Math.min(2, (prevWidget?.fails ?? 0) + 1) : 0;
  const widget = {
    at: now.toISOString(),
    ...widgetSummary(computeAll(rows, settings, now)),
    fails,
    problem: failure && (failure.kind === 'auth' || fails >= 2) ? failure.kind : null,
  };
  if (!prevWidget || strip(prevWidget) !== strip(widget)) {
    await writeFile(widgetPath, JSON.stringify(widget));
    changed = true;
  }
  // Fail the job (GitHub then emails) once per problem, not every half hour.
  const notify = Boolean(widget.problem) && widget.problem !== (prevWidget?.problem ?? null);
  return { changed, notify, widget };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const settings = await readJSON(new URL('../config.json', import.meta.url));
  process.env.TZ = settings.timeZone; // days and bedtimes are his, not UTC's
  const missing = ['SLEEP_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN']
    .filter((k) => !process.env[k]);
  if (missing.length) {
    console.log(`Not set up yet. Missing repository secrets: ${missing.join(', ')}`);
    process.exit(process.env.GITHUB_EVENT_NAME === 'schedule' ? 0 : 1);
  }
  const { changed, notify } = await runSync({ dir: process.env.DATA_DIR ?? '_data', settings, env: process.env });
  console.log(changed ? 'New data to publish.' : 'Nothing new.');
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\nnotify=${notify}\n`);
  }
}
