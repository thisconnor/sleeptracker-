// tests.js - the maths. Run with `node tests/tests.js`.

import { test, assert, assertEq, assertClose, report } from './runner.js';
import {
  sleepDebtMin, debtZone, energyPotential, consistencyScore,
} from '../js/metrics.js';
import { energyAt, todayWake, predictedBed, buildZones, curvePoints } from '../js/schedule.js';
import { minuteOfDay } from '../js/sessions.js';
import { demoStoreRows } from '../js/demo.js';
import { pickGreeting } from '../js/greeting.js';
import { goodZoneStreaks, celebrationFor } from '../js/streaks.js';
import { nightsFromRows } from '../js/store.js';
import { computeAll } from '../js/compute.js';
import { repaymentExtraMin, bedtimePlan, napWindow } from '../js/planner.js';

const D = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const NOW = D(2026, 6, 11, 7, 30);
const MIN = 60000;
const night = (totalMin, hasData = true) => ({ totalMin, hasData });
const exactNights = (needMin, n = 14) => Array.from({ length: n }, () => night(needMin));
const SUM_W = Array.from({ length: 14 }, (_, i) => Math.exp(-i / 7)).reduce((a, b) => a + b);

test('debt is zero when need is met exactly', () => {
  assertClose(sleepDebtMin(exactNights(480), 480), 0, 1e-9);
});

test('an hour lost last night adds an hour, and the same hour fades with age', () => {
  const shortBy2hAt = (i) => {
    const nights = exactNights(480);
    nights[i] = night(360);
    return sleepDebtMin(nights, 480);
  };
  assertClose(shortBy2hAt(0), 120, 1e-9, 'last night counts in full');
  for (let i = 1; i < 14; i++) assert(shortBy2hAt(i) < shortBy2hAt(i - 1), 'older counts less');
  assertClose(1 / SUM_W, 0.15, 0.005, 'last night is about 15% of the weight');
});

test('a steady one-hour shortfall settles near 6.5h, not 14h', () => {
  assertClose(sleepDebtMin(exactNights(420), 480) / 60, 6.5, 0.05);
});

test('oversleep offsets debt and the total clamps at zero', () => {
  const nights = exactNights(480);
  nights[1] = night(360); // 2h short two nights ago
  nights[0] = night(600); // 2h oversleep last night
  assertClose(sleepDebtMin(nights, 480), 0, 1e-9, 'recent oversleep outweighs older shortfall');
  assertClose(sleepDebtMin(exactNights(600), 480), 0, 1e-9, 'all-oversleep clamps at 0');
});

test('debt zones', () => {
  assertEq(debtZone(0), 'good');
  assertEq(debtZone(300), 'good');
  assertEq(debtZone(301), 'moderate');
  assertEq(debtZone(601), 'high');
});

test('energy potential loses 5 points per hour of debt', () => {
  assertEq(energyPotential(0), 100);
  assertEq(energyPotential(300), 75);
  assertEq(energyPotential(600), 50);
  assertEq(energyPotential(5000), 10);
});

// -------------------------------------------------------- need suggestion

test('consistency: identical midpoints score 100', () => {
  const nights = Array.from({ length: 7 }, () => ({ mainSession: { midMin: 180 } }));
  assertEq(consistencyScore(nights).score, 100);
});

test('consistency: ±2h alternation scores ~0, midnight wrap is handled', () => {
  const wild = Array.from({ length: 8 }, (_, i) => ({ mainSession: { midMin: i % 2 ? 120 : 360 } }));
  assertEq(consistencyScore(wild).score, 0);
  const wrapped = Array.from({ length: 8 }, (_, i) => ({ mainSession: { midMin: i % 2 ? 1380 : 60 } }));
  const c = consistencyScore(wrapped);
  assert(c.score > 45 && c.score < 55, `midnight wrap should read ~50, got ${c.score}`);
  assertEq(consistencyScore([{ mainSession: { midMin: 0 } }]), null, 'needs 3+ nights');
});

// --------------------------------------------------------------- schedule

test('predicted bedtime and melatonin window', () => {
  const wake = D(2026, 6, 11, 7, 0);
  const bed = predictedBed(wake, 480);
  assertEq(bed.getHours(), 23);
  const zones = buildZones(wake, bed);
  const mel = zones.find((z) => z.id === 'melatonin');
  assertEq(mel.start.getHours(), 21);
  assertEq(mel.end.getHours(), 22);
  for (let i = 1; i < zones.length; i++) assert(zones[i].start >= zones[i - 1].start, 'sorted');
  const evening = zones.find((z) => z.id === 'eveningPeak');
  assert(evening.end.getTime() <= bed.getTime() - 1.5 * 3600000, 'evening peak ends before wind-down');
});

test('energy curve shape: groggy start, high morning, low dip, bounded', () => {
  assertEq(energyAt(-2, 16, 100), 8, 'asleep before wake');
  assert(energyAt(0, 16, 100) < 25, 'sleep inertia');
  assert(energyAt(2.5, 16, 100) > 80, 'morning peak');
  assert(energyAt(8, 16, 100) < 40, 'afternoon dip');
  assert(energyAt(14.5, 16, 100) > energyAt(8, 16, 100), 'evening recovers');
  assert(energyAt(18, 16, 100) < 30, 'wind-down falls off');
  for (let t = -1; t <= 24; t += 0.25) {
    const e = energyAt(t, 16, 50);
    assert(e >= 0 && e <= 100, `bounded at t=${t}`);
  }
  assert(energyAt(2.5, 16, 0) < energyAt(2.5, 16, 100), 'high debt damps peaks');
});

test('todayWake uses last night, else circular mean of recent wakes', () => {
  const real = todayWake(
    [{ mainSession: { end: D(2026, 6, 11, 6, 45) } }],
    NOW,
  );
  assertEq(real.getHours(), 6);
  assertEq(real.getMinutes(), 45);
  const nights = [
    { mainSession: null },
    { mainSession: { end: D(2026, 6, 10, 6, 50) } },
    { mainSession: { end: D(2026, 6, 9, 7, 0) } },
    { mainSession: { end: D(2026, 6, 8, 7, 10) } },
  ];
  const mean = todayWake(nights, NOW);
  assertEq(mean.getHours(), 7);
  assertEq(mean.getDate(), 11, 'mean wake lands today');
  const fallback = todayWake([{ mainSession: null }], NOW);
  assertEq(fallback.getHours(), 7, 'default 7:00');
});

test('curvePoints spans the local day and stays in range', () => {
  const pts = curvePoints(D(2026, 6, 11, 6, 45), 480, 80);
  assertEq(pts.length, 145);
  assertEq(pts[0].time.getHours(), 0);
  assertEq(pts[0].value, 8, 'asleep at midnight');
  for (const p of pts) assert(p.value >= 0 && p.value <= 100);
});

// --------------------------------------------------------------- settings

test('repayment pacing: gentle, stepped, capped at an hour', () => {
  assertEq(repaymentExtraMin(0), 0);
  assertEq(repaymentExtraMin(120), 30);
  assertEq(repaymentExtraMin(300), 60);
  assertEq(repaymentExtraMin(900), 60, 'capped');
});

test('plain debt mode is a literal clamped sum', () => {
  const nights = exactNights(420); // 1h short x14
  assertClose(sleepDebtMin(nights, 480, 'plain'), 840, 1e-9);
  nights[0] = night(600);
  assertClose(sleepDebtMin(nights, 480, 'plain'), 840 - 60 - 120, 1e-9, 'oversleep offsets linearly');
  assertClose(sleepDebtMin(exactNights(600), 480, 'plain'), 0, 1e-9);
});

// ------------------------------------------------------ demo store rows

test('demoStoreRows builds weeks of coherent history', () => {
  const rows = demoStoreRows('watch', NOW, 42);
  assert(rows.length >= 35, `expected >=35 rows, got ${rows.length}`);
  assert(rows.every((r) => r.id && r.end > r.start));
  const nights = nightsFromRows(rows, NOW, 42);
  const withData = nights.filter((n) => n.hasData).length;
  assert(withData >= 30, `expected >=30 nights with data, got ${withData}`);
  assert(nights[0].hasData, 'last night always present');
  const withStages = nights.filter((n) => n.mainSession?.hasStages).length;
  assert(withStages >= 30, 'watch demo carries stages');
  assertEq(demoStoreRows('watch', NOW, 42).length, rows.length, 'deterministic');
});

// -------------------------------------------------------------- greeting


test('greeting: salutation uses the name and time of day', () => {
  const morning = pickGreeting({ name: 'Connor', now: D(2026, 7, 11, 8, 0) });
  assertEq(morning.salutation, 'Morning, Connor');
  assert(morning.quip.length > 0);
  const anon = pickGreeting({ now: D(2026, 7, 11, 19, 0) });
  assertEq(anon.salutation, 'Good evening');
  const late = pickGreeting({ name: 'Connor', now: D(2026, 7, 11, 2, 30) });
  assertEq(late.salutation, 'Still up, Connor?');
});

test('greeting: picks are stable within a day', () => {
  const args = { name: 'A', now: D(2026, 7, 11, 15, 0), debtMin: 700 };
  assertEq(pickGreeting(args).quip, pickGreeting(args).quip);
});

// --------------------------------------------------------- streaks/social

test('good-zone streaks count, break on gaps, and track the best run', () => {
  const mk = (debts, data) => ({
    nights: debts.map((_, i) => ({ hasData: data ? data[i] : true })),
    series: debts,
  });
  const clean = mk([100, 200, 250, 400, 100, 100]);
  assertEq(goodZoneStreaks(clean.nights, clean.series).current, 3, 'stops at the 400 reading');
  assertEq(goodZoneStreaks(clean.nights, clean.series).best, 3);

  const gap = mk([100, 100, 100], [false, true, true]);
  assertEq(goodZoneStreaks(gap.nights, gap.series).current, 2, "today unsynced doesn't break yesterday's streak");

  const broken = mk([100, 100, 100], [true, false, true]);
  assertEq(goodZoneStreaks(broken.nights, broken.series).current, 1, 'a missing middle night breaks the run');

  const longBest = mk([400, 100, 100, 100, 100, 400, 100]);
  assertEq(goodZoneStreaks(longBest.nights, longBest.series).current, 0);
  assertEq(goodZoneStreaks(longBest.nights, longBest.series).best, 4);
});

test('celebrations: zero debt and milestone streaks, once each', () => {
  assertEq(celebrationFor({ debtMin: 10, streaks: { current: 0, best: 0 }, hasAnyData: true }).id, 'zero-debt');
  assertEq(celebrationFor({ debtMin: 10, streaks: null, hasAnyData: false }), null, 'no data, no party');
  const m = celebrationFor({ debtMin: 200, streaks: { current: 7, best: 7 }, hasAnyData: true });
  assertEq(m.id, 'streak-7');
  assert(/personal best/.test(m.message));
  assertEq(celebrationFor({ debtMin: 200, streaks: { current: 6, best: 9 }, hasAnyData: true }), null, '6 is not a milestone');
});

// ------------------------------------------------- the bugs from December

test('missing nights are unknown, not perfect', () => {
  const short = (known) => sleepDebtMin(
    Array.from({ length: 14 }, (_, i) => (i < known ? night(390) : night(0, false))), 480) / 60;
  assertClose(short(14), 1.5 * SUM_W, 0.01, 'full record');
  assertClose(short(7), 1.5 * SUM_W, 0.01, 'half a record of the same habit reads the same');
  assert(short(1) >= 1.5 && short(1) < 4, `one night stays modest, got ${short(1)}`);
  for (let k = 1; k < 14; k++) assert(short(k + 1) >= short(k) - 1e-9, 'no jumps down as nights arrive');
  assertEq(sleepDebtMin(Array.from({ length: 14 }, () => night(0, false)), 480), 0, 'no data');
});

const woke = (start, end) => ({ mainSession: { start: +start, end: +end }, naps: [] });
const nine = { needMin: 480, wakeTargetMin: 540 };

test('still up at 12:30 AM: the plan is for tonight, not tomorrow', () => {
  const now = D(2026, 12, 24, 0, 30);
  const nights = [{ mainSession: null }, woke(D(2026, 12, 23, 1), D(2026, 12, 23, 9))];
  const plan = bedtimePlan({ nights, settings: nine, now });
  assertEq(+plan.bedtime, +D(2026, 12, 24, 1, 0));
  assertEq(+plan.wakeTarget, +D(2026, 12, 24, 9, 0));
});

test('still up at 4 AM: tonight still ends at the usual wake', () => {
  const plan = bedtimePlan({ nights: [{ mainSession: null }], settings: nine, now: D(2026, 12, 24, 4, 0) });
  assertEq(+plan.wakeTarget, +D(2026, 12, 24, 9, 0));
});

test('awake early, or before the band has synced: the plan moves to the next night', () => {
  const next = +D(2026, 12, 25, 9, 0);
  const slept = [woke(D(2026, 12, 24, 0), D(2026, 12, 24, 5))];
  assertEq(+bedtimePlan({ nights: slept, settings: nine, now: D(2026, 12, 24, 5, 30) }).wakeTarget, next, 'slept, up early');
  assertEq(+bedtimePlan({ nights: [{ mainSession: null }], settings: nine, now: D(2026, 12, 24, 7, 30) }).wakeTarget, next, 'not synced yet');
  assertEq(+bedtimePlan({ nights: slept, settings: nine, now: D(2026, 12, 24, 22, 0) }).wakeTarget, next, 'evening');
});

test('repayment and caffeine count back from the wake target', () => {
  const plan = bedtimePlan({ settings: nine, debtMin: 300, now: D(2026, 12, 24, 20, 0) });
  assertEq(plan.extraMin, 60);
  assertEq(+plan.bedtime, +D(2026, 12, 25, 0, 0));
  assertEq(+plan.caffeineCutoff, +D(2026, 12, 24, 14, 0));
  assertEq(repaymentExtraMin(20, { mode: 'fixed', fixedMin: 45 }), 20, 'never past the debt');
});

test('nap window is what is left of the dip', () => {
  const dip = { start: D(2026, 12, 24, 15, 0), end: D(2026, 12, 24, 17, 30) };
  assertEq(napWindow({ dip, now: D(2026, 12, 24, 12) }).durationMin, 90);
  assertEq(+napWindow({ dip, now: D(2026, 12, 24, 16, 30) }).start, +D(2026, 12, 24, 16, 30));
  assertEq(napWindow({ dip, now: D(2026, 12, 24, 17, 15) }), null);
});

test('debt holds past midnight until today\u2019s sleep is in, then moves', () => {
  const row = (day, h) => ({
    id: `r${day}`, start: D(2026, 12, day, 1), end: D(2026, 12, day, 1 + h), kind: 'sleep',
    asleepMin: h * 60, inBedMin: null, stages: null, source: 'fitbit', localDate: `2026-12-${day}`,
  });
  const rows = Array.from({ length: 14 }, (_, i) => row(12 + i, i % 2 ? 6 : 8));
  const at = (now, list = rows) => computeAll(list, { needMin: 480, debtMode: 'weighted' }, now);
  const evening = at(D(2026, 12, 25, 23, 50));
  const afterMidnight = at(D(2026, 12, 26, 0, 6));
  assertEq(afterMidnight.debtMin, evening.debtMin);
  assertEq(afterMidnight.prevDebtMin, evening.prevDebtMin);
  assertEq(afterMidnight.missingCount, 0);
  assert(at(D(2026, 12, 26, 9), [...rows, row(26, 5)]).debtMin > evening.debtMin, 'a short night adds');
  assertEq(at(D(2026, 12, 27, 0, 6)).missingCount, 1, 'a skipped night is a gap from the next day');
});

test('greeting: an unsynced morning points at Google Health', () => {
  const g = pickGreeting({ now: D(2026, 12, 24, 10), nights: [{ hasData: false }, { hasData: true }] });
  assert(/Google Health/.test(g.quip), g.quip);
});

report();
