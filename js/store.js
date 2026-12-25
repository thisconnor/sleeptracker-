// store.js - the sleep row model, how syncs merge, and how rows become
// nights. Pure module: no DOM, no network. Used by the app and the sync job.
//
// A row is one sleep or nap:
//   { id, start: Date, end: Date, kind: 'sleep'|'nap', asleepMin,
//     inBedMin|null, stages|null, source: 'fitbit'|'seed',
//     localDate: 'YYYY-MM-DD' (the day you woke, where you woke) }

import { dateKey, minuteOfDay } from './sessions.js';

const MS_PER_MIN = 60000;
const durationMin = (r) => (r.end - r.start) / MS_PER_MIN;

function overlapMin(a, b) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)) / MS_PER_MIN;
}

const sameSleep = (a, b) =>
  overlapMin(a, b) > 0.5 * Math.min(durationMin(a), durationMin(b));

// Google is the source of truth. Inside the window we just fetched, what
// Google says replaces what we had: a night that first synced half finished
// is corrected, and one deleted in Google Health disappears. An empty reply
// never wipes anything, since that is far more likely a hiccup.
// Seed rows (typed in from RISE) only fill days the Fitbit has nothing for.
export function mergeSync(existing, incoming, windowStart, seeds = null) {
  const fitbitOld = existing.filter((r) => r.source !== 'seed');
  const seedRows = seeds ?? existing.filter((r) => r.source === 'seed');
  const ids = new Set(incoming.map((r) => r.id));
  const kept = fitbitOld.filter((r) => {
    if (ids.has(r.id)) return false;
    if (incoming.length === 0) return true;
    if (r.end >= windowStart) return false;
    return !incoming.some((n) => sameSleep(n, r));
  });
  const fitbit = [...kept, ...incoming];
  const covered = new Set(fitbit.map(rowDate));
  return [...fitbit, ...seedRows.filter((r) => !covered.has(rowDate(r)))]
    .sort((a, b) => a.start - b.start);
}

export const rowDate = (r) => r.localDate ?? dateKey(r.end);

// nights[0] is today (sleep that ended this morning). Two rows covering the
// same sleep count once: the longer one stays.
export function nightsFromRows(rows, now = new Date(), days = 14) {
  const byKey = new Map();
  for (const row of [...rows].sort((a, b) => durationMin(b) - durationMin(a))) {
    const key = rowDate(row);
    const list = byKey.get(key) ?? [];
    if (list.some((r) => sameSleep(r, row))) continue;
    list.push(row);
    byKey.set(key, list);
  }

  const nights = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = dateKey(date);
    const list = (byKey.get(key) ?? [])
      .sort((a, b) => a.start - b.start)
      .map(rowToSessionView);
    const main = list
      .filter((s) => !s.isNap)
      .sort((a, b) => b.asleepMin - a.asleepMin)[0] ?? null;
    nights.push({
      date,
      key,
      sessions: list,
      mainSession: main,
      naps: list.filter((s) => s.isNap),
      totalMin: list.reduce((t, s) => t + s.asleepMin, 0),
      hasData: list.length > 0,
    });
  }
  return nights;
}

export function rowToSessionView(row) {
  const stages = row.stages ?? { core: 0, deep: 0, rem: 0, awake: 0 };
  return {
    id: row.id,
    row,
    start: row.start.getTime(),
    end: row.end.getTime(),
    asleepMin: row.asleepMin,
    inBedMin: row.inBedMin ?? 0,
    efficiency: row.inBedMin ? Math.min(1, row.asleepMin / row.inBedMin) : null,
    stages,
    hasStages: stages.core + stages.deep + stages.rem > 0,
    isNap: row.kind === 'nap',
    midMin: minuteOfDay(new Date((row.start.getTime() + row.end.getTime()) / 2)),
  };
}

export const rowToJSON = (r) => ({
  ...r,
  start: r.start.toISOString(),
  end: r.end.toISOString(),
});

export const rowFromJSON = (j) => ({
  ...j,
  start: new Date(j.start),
  end: new Date(j.end),
});
