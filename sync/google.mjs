// google.mjs - reads sleep from the Google Health API. Read-only.

import { rowDate } from '../js/store.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints:reconcile';
export const SCOPE = 'https://www.googleapis.com/auth/googlehealth.sleep.readonly';

// kind 'auth' means Connor has to approve access again; anything else is
// probably temporary.
export class SyncError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, init, { fetchFn, pauseMs }) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await wait(pauseMs * 2 ** (attempt - 1));
    let res;
    try { res = await fetchFn(url, init); } catch (err) { last = `network: ${err.message}`; continue; }
    if (res.status === 429 || res.status >= 500) { last = `HTTP ${res.status}`; continue; }
    return res;
  }
  throw new SyncError('error', `Google did not answer after 4 tries (${last}).`);
}

export async function accessToken({ clientId, clientSecret, refreshToken }, opts) {
  const res = await request(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret,
      refresh_token: refreshToken, grant_type: 'refresh_token',
    }),
  }, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new SyncError('auth', `Google refused the saved sign-in (${body.error ?? res.status}).`);
  }
  return body.access_token;
}

const seconds = (offset) => Number.parseInt(offset ?? '', 10);

// The calendar day the sleep ended, on the clock where it happened. It comes
// from Google's own offset, so a trip across time zones can't move a night.
function localDay(end, offset) {
  const s = seconds(offset);
  if (!Number.isFinite(s)) return null;
  return new Date(end.getTime() + s * 1000).toISOString().slice(0, 10);
}

const NAP_MAX_MIN = 180;
function isNap(sleep, asleepMin, start, end) {
  if (sleep.metadata?.nap != null) return Boolean(sleep.metadata.nap);
  if (sleep.metadata?.mainSleep) return false;
  const mid = new Date((start.getTime() + end.getTime()) / 2);
  const s = seconds(sleep.interval.endUtcOffset);
  const hour = Number.isFinite(s)
    ? new Date(mid.getTime() + s * 1000).getUTCHours()
    : mid.getHours();
  return asleepMin < NAP_MAX_MIN && hour >= 9 && hour < 21;
}

const num = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));

// One Google data point -> one row, or null if it holds no usable sleep.
export function toRow(point) {
  const sleep = point?.sleep;
  const start = new Date(sleep?.interval?.startTime ?? NaN);
  const end = new Date(sleep?.interval?.endTime ?? NaN);
  if (!(end > start)) return null;

  const sums = { LIGHT: 0, DEEP: 0, REM: 0, AWAKE: 0 };
  let staged = 0;
  for (const st of sleep.stages ?? []) {
    const min = (new Date(st.endTime) - new Date(st.startTime)) / 60000;
    if (!(min > 0)) continue;
    if (st.type in sums) sums[st.type] += min;
    if (st.type !== 'AWAKE') staged += min;
  }
  const spanMin = (end - start) / 60000;
  // Google's own total wins, so our number always matches Google Health.
  const asleepMin = num(sleep.summary?.minutesAsleep)
    ?? (staged > 0 ? staged : spanMin - (num(sleep.summary?.minutesAwake) ?? 0));
  if (!(asleepMin > 0)) return null;

  const name = point.dataPointName ?? point.name ?? '';
  const detailed = sums.LIGHT + sums.DEEP + sums.REM > 0;
  const row = {
    id: name.split('/').pop() || `t${start.getTime()}`,
    start,
    end,
    kind: isNap(sleep, asleepMin, start, end) ? 'nap' : 'sleep',
    asleepMin: Math.round(asleepMin),
    inBedMin: Math.round(num(sleep.summary?.minutesInSleepPeriod) ?? spanMin),
    stages: detailed ? {
      core: Math.round(sums.LIGHT), deep: Math.round(sums.DEEP),
      rem: Math.round(sums.REM), awake: Math.round(sums.AWAKE),
    } : null,
    source: 'fitbit',
    localDate: localDay(end, sleep.interval.endUtcOffset),
  };
  row.localDate = rowDate(row);
  return row;
}

// Everything that ended at or after `since`, from Fitbit and Pixel devices
// only, so sleep guessed by the iPhone can never get mixed in.
export async function fetchSleep(creds, since, { fetchFn = fetch, pauseMs = 1500 } = {}) {
  const opts = { fetchFn, pauseMs };
  const token = await accessToken(creds, opts);
  // Google's docs name the family both ways; take whichever this API accepts.
  const families = ['google-wearables', 'users/me/dataSourceFamilies/google-wearables'];
  const points = [];
  let pageToken = '';
  let family = 0;
  for (let page = 0; page < 40; page++) {
    const q = new URLSearchParams({
      pageSize: '25',
      dataSourceFamily: families[family],
      filter: `sleep.interval.end_time >= "${since.toISOString()}"`,
    });
    if (pageToken) q.set('pageToken', pageToken);
    const res = await request(`${API}?${q}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }, opts);
    const body = await res.json().catch(() => ({}));
    if (res.status === 400 && page === 0 && family === 0) { family = 1; page = -1; continue; }
    if (res.status === 401 || res.status === 403) {
      throw new SyncError('auth', `Google Health denied access (${body.error?.status ?? res.status}).`);
    }
    if (!res.ok) throw new SyncError('error', `Google Health answered ${body.error?.status ?? res.status}.`);
    points.push(...(body.dataPoints ?? []));
    pageToken = body.nextPageToken ?? '';
    if (!pageToken) return points.map(toRow).filter(Boolean);
  }
  throw new SyncError('error', 'Google Health kept sending pages; stopped at 1,000 records.');
}
