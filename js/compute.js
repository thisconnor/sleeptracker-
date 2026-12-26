// compute.js - rows + settings in, every number out. The app and the sync
// job both call this, so the widget can never disagree with the app.

import {
  sleepDebtMin, debtZone, debtSeries, energyPotential, knownNights, CONFIDENT_NIGHTS,
} from './metrics.js';
import { buildSchedule } from './schedule.js';
import { bedtimePlan, napWindow } from './planner.js';
import { nightsFromRows } from './store.js';
import { goodZoneStreaks } from './streaks.js';

export function computeAll(rows, settings, now = new Date()) {
  const nightsLong = nightsFromRows(rows, now, 92);
  const nights14 = nightsLong.slice(0, 14);
  const { needMin, debtMode: mode } = settings;
  // Until today's sleep is in, today is not a missing night: he is still up,
  // or the band has not synced. So the debt holds at its last value, as it
  // does in RISE. At the next midnight an empty day does become a gap.
  const waiting = nightsLong[0].hasData ? 0 : 1;
  const settled = nightsLong.slice(waiting, waiting + 14);
  const debtMin = sleepDebtMin(settled, needMin, mode);
  const seriesLong = debtSeries(nightsLong, needMin, mode);
  seriesLong[0] = debtMin;
  const energy = energyPotential(debtMin);
  const schedule = buildSchedule(nights14, needMin, energy, now);
  const known = knownNights(settled);
  return {
    now,
    needMin,
    nights14,
    nightsLong,
    debtMin,
    prevDebtMin: seriesLong[waiting + 1] ?? NaN,
    seriesLong,
    zone: debtZone(debtMin),
    known,
    confident: known >= CONFIDENT_NIGHTS,
    missingCount: 14 - known,
    energy,
    schedule,
    plan: bedtimePlan({ nights: nights14, settings, debtMin, now }),
    napSlot: napWindow({ dip: schedule.zones.find((z) => z.id === 'dip'), now }),
    streaks: goodZoneStreaks(nightsLong, seriesLong),
    freshness: rows.length ? new Date(Math.max(...rows.map((r) => r.end))) : null,
  };
}

// The only plain-text numbers that leave the vault.
export function widgetSummary(vm) {
  const last = vm.nights14.find((n) => n.hasData) ?? null;
  return {
    v: 1,
    debtMin: Math.round(vm.debtMin),
    zone: vm.zone,
    confident: vm.confident,
    needMin: vm.needMin,
    lastNight: last ? { date: last.key, asleepMin: Math.round(last.totalMin) } : null,
    bedtime: vm.plan.bedtime.toISOString(),
    dataThrough: vm.freshness?.toISOString() ?? null,
  };
}
