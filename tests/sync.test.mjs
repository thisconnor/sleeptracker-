// sync.test.mjs - the sync job against a pretend Google Health.
// Run with `node tests/sync.test.mjs`.

process.env.TZ = 'America/Los_Angeles';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toRow, fetchSleep, SyncError } from '../sync/google.mjs';
import { runSync, parseSeeds } from '../sync/run.mjs';
import { mergeSync, nightsFromRows, rowFromJSON } from '../js/store.js';
import { seal, open, makeKey } from '../js/vault.js';

const settings = JSON.parse(await readFile(new URL('../config.json', import.meta.url)));
const NOW = new Date('2026-12-25T18:00:00Z'); // 10 AM in California
const DAY = 86400000;

// A Google data point: PST clock times in, API shape out.
function point(id, start, end, { asleep, offset = '-28800s', meta = { mainSleep: true }, stages } = {}) {
  return {
    dataPointName: `users/me/dataTypes/sleep/dataPoints/${id}`,
    sleep: {
      interval: { startTime: start, startUtcOffset: offset, endTime: end, endUtcOffset: offset },
      type: stages ? 'STAGES' : 'CLASSIC',
      stages,
      metadata: meta,
      summary: { minutesInSleepPeriod: String((new Date(end) - new Date(start)) / 60000), minutesAsleep: asleep == null ? undefined : String(asleep) },
    },
  };
}
const row = (...a) => toRow(point(...a));
const night = (back, asleep = 420) => {
  const end = new Date(+NOW - back * DAY - 3600e3);
  return point(`n${back}`, new Date(+end - (asleep + 25) * 60000).toISOString(), end.toISOString(), { asleep });
};

async function sandbox(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'sleep-'));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true }); }
}
const quiet = { settings, log: () => {} };
const json = async (dir, f) => JSON.parse(await readFile(join(dir, f)));
const reply = (status, body) => ({ status, ok: status < 300, json: async () => body });

test('our total is Google\u2019s total, and stages add up', () => {
  const r = row('a', '2026-12-25T09:00:00Z', '2026-12-25T17:00:00Z', {
    asleep: 455,
    stages: [
      { type: 'LIGHT', startTime: '2026-12-25T09:00:00Z', endTime: '2026-12-25T13:00:00Z' },
      { type: 'DEEP', startTime: '2026-12-25T13:00:00Z', endTime: '2026-12-25T14:30:00Z' },
      { type: 'AWAKE', startTime: '2026-12-25T14:30:00Z', endTime: '2026-12-25T14:55:00Z' },
      { type: 'REM', startTime: '2026-12-25T14:55:00Z', endTime: '2026-12-25T17:00:00Z' },
    ],
  });
  assert.equal(r.asleepMin, 455);
  assert.deepEqual(r.stages, { core: 240, deep: 90, rem: 125, awake: 25 });
  assert.equal(r.localDate, '2026-12-25');
});

test('naps, 3 AM bedtimes and evening dozes land where they should', () => {
  const none = { meta: {} };
  assert.equal(row('n', '2026-12-25T22:00:00Z', '2026-12-25T23:00:00Z', none).kind, 'nap', '2 PM nap');
  assert.equal(row('m', '2026-12-25T11:00:00Z', '2026-12-25T18:00:00Z', none).kind, 'sleep', '3 AM to 10 AM');
  assert.equal(row('s', '2026-12-25T11:00:00Z', '2026-12-25T13:00:00Z', none).kind, 'sleep', 'short night');
  assert.equal(row('e', '2026-12-26T04:30:00Z', '2026-12-26T06:00:00Z', none).kind, 'sleep', 'late evening');
});

test('a night abroad belongs to the day he woke there', () => {
  const tokyo = row('t', '2026-12-24T15:00:00Z', '2026-12-24T22:30:00Z', { asleep: 430, offset: '32400s' });
  assert.equal(tokyo.localDate, '2026-12-25');
});

test('clocks going back: the extra hour is real sleep', () => {
  const r = row('d', '2026-11-01T07:00:00Z', '2026-11-01T16:00:00Z');
  assert.equal(r.asleepMin, 540);
  assert.equal(r.localDate, '2026-11-01');
});

test('unusable records are dropped', () => {
  assert.equal(toRow({}), null);
  assert.equal(toRow(point('x', 'nope', '2026-12-25T17:00:00Z')), null);
  assert.equal(row('z', '2026-12-25T09:00:00Z', '2026-12-25T17:00:00Z', { asleep: 0 }), null);
});

const since = new Date(+NOW - 14 * DAY);

test('a half-synced night is replaced when the rest arrives, same id or not', () => {
  const half = row('a', '2026-12-25T09:00:00Z', '2026-12-25T12:30:00Z', { asleep: 200 });
  for (const id of ['a', 'b']) {
    const full = row(id, '2026-12-25T09:00:00Z', '2026-12-25T17:00:00Z', { asleep: 455 });
    const rows = mergeSync([half], [full], since);
    assert.equal(rows.length, 1);
    assert.equal(nightsFromRows(rows, NOW)[0].totalMin, 455);
  }
});

test('deleted in Google means deleted here; an empty reply deletes nothing; old nights stay', () => {
  const a = toRow(night(0)); const b = toRow(night(1)); const old = toRow(night(40));
  assert.deepEqual(mergeSync([old, b, a], [a], since).map((r) => r.id), ['n40', 'n0']);
  assert.equal(mergeSync([old, b, a], [], since).length, 3);
});

test('two overlapping records of one night count once, split sleep adds up', () => {
  const long = row('l', '2026-12-25T08:00:00Z', '2026-12-25T16:00:00Z', { asleep: 450 });
  const dup = row('d', '2026-12-25T07:30:00Z', '2026-12-25T15:00:00Z', { asleep: 430 });
  assert.equal(nightsFromRows([dup, long], NOW)[0].totalMin, 450);
  const late = row('p', '2026-12-25T17:00:00Z', '2026-12-25T17:50:00Z', { asleep: 45, meta: {} });
  assert.equal(nightsFromRows([long, late], NOW)[0].totalMin, 495);
});

test('RISE nights fill gaps only, and step aside for the Fitbit', () => {
  const seeds = parseSeeds('2026-12-24 01:30-09:05 7:10\n2026-12-25 23:40-07:10');
  assert.equal(seeds[0].asleepMin, 430);
  assert.equal(seeds[1].asleepMin, 450, 'bedtime before midnight belongs to the evening before');
  assert.equal(parseSeeds('2026-12-22 01:00-09:00 +1:05')[0].asleepMin, 545, 'naps add to the day');
  const rows = mergeSync([], [toRow(night(0))], since, seeds);
  assert.deepEqual(rows.map((r) => r.source), ['seed', 'fitbit']);
  assert.throws(() => parseSeeds('yesterday, 8h'));
});

test('the vault opens with its key only', async () => {
  const key = makeKey();
  const box = await seal({ hi: 'there' }, key);
  assert.deepEqual(await open(box, key), { hi: 'there' });
  await assert.rejects(open(box, makeKey()), /does not open/);
  await assert.rejects(open(box, 'short'), /not a valid/);
});

test('full run: saves encrypted, publishes few numbers, then stays quiet', () => sandbox(async (dir) => {
  const env = { SLEEP_KEY: makeKey() };
  const points = Array.from({ length: 14 }, (_, i) => toRow(night(i)));
  const run = (now = NOW) => runSync({ ...quiet, dir, env, now, fetchImpl: async () => points });
  assert.equal((await run()).changed, true);
  const raw = await readFile(join(dir, 'nights.json'), 'utf8');
  assert.ok(!raw.includes('asleepMin') && !raw.includes('2026-12'), 'nothing readable');
  const w = await json(dir, 'widget.json');
  assert.deepEqual(Object.keys(w).sort(), ['at', 'bedtime', 'confident', 'dataThrough', 'debtMin', 'fails', 'lastNight', 'needMin', 'problem', 'v', 'zone']);
  assert.equal(w.debtMin, 390, "an hour short every night, faded");
  assert.equal(w.lastNight.asleepMin, 420);
  assert.equal((await run(new Date(+NOW + 1800e3))).changed, false, 'half an hour later, nothing new');
}));

test('trouble: old data survives, one email per problem, then recovery', () => sandbox(async (dir) => {
  const env = { SLEEP_KEY: makeKey() };
  const good = async () => [toRow(night(0))];
  const bad = (kind) => async () => { throw new SyncError(kind, 'x'); };
  const run = (fetchImpl) => runSync({ ...quiet, dir, env, now: NOW, fetchImpl });
  await run(good);
  const saved = await readFile(join(dir, 'nights.json'), 'utf8');
  assert.equal((await run(bad('error'))).notify, false, 'one blip is ignored');
  assert.equal((await run(bad('error'))).notify, true, 'twice in a row is a problem');
  assert.equal((await run(bad('error'))).notify, false, 'told once');
  assert.equal((await run(bad('auth'))).notify, true, 'lost access is a new problem');
  assert.equal(await readFile(join(dir, 'nights.json'), 'utf8'), saved);
  assert.equal((await run(good)).widget.problem, null);
}));

test('a wrong key stops the job before it writes anything', () => sandbox(async (dir) => {
  const fetchImpl = async () => [toRow(night(0))];
  await runSync({ ...quiet, dir, env: { SLEEP_KEY: makeKey() }, now: NOW, fetchImpl });
  const saved = await readFile(join(dir, 'nights.json'), 'utf8');
  await assert.rejects(runSync({ ...quiet, dir, env: { SLEEP_KEY: makeKey() }, now: NOW, fetchImpl }));
  assert.equal(await readFile(join(dir, 'nights.json'), 'utf8'), saved);
}));

test('talking to Google: pages, retries, the two source names, lost access', async () => {
  const creds = { clientId: 'i', clientSecret: 's', refreshToken: 'r' };
  const calls = [];
  const script = [
    reply(200, { access_token: 'T' }),
    reply(400, { error: { status: 'INVALID_ARGUMENT' } }),
    reply(503, {}),
    reply(200, { dataPoints: [night(0)], nextPageToken: 'p2' }),
    reply(200, { dataPoints: [night(1)] }),
  ];
  const fetchFn = async (url) => { calls.push(String(url)); return script.shift(); };
  const rows = await fetchSleep(creds, since, { fetchFn, pauseMs: 0 });
  assert.deepEqual(rows.map((r) => r.id), ['n0', 'n1']);
  assert.match(calls[1], /dataSourceFamily=google-wearables&/);
  assert.match(calls[3], /dataSourceFamily=users%2Fme/);
  assert.match(calls[4], /pageToken=p2/);
  await assert.rejects(
    fetchSleep(creds, since, { fetchFn: async () => reply(400, { error: 'invalid_grant' }), pauseMs: 0 }),
    (e) => e.kind === 'auth');
  await assert.rejects(
    fetchSleep(creds, since, { fetchFn: async () => reply(500, {}), pauseMs: 0 }),
    (e) => e.kind === 'error');
});

test('rows survive the round trip to disk', () => {
  const r = toRow(night(0));
  assert.deepEqual(rowFromJSON(JSON.parse(JSON.stringify(r))), r);
});
