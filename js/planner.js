// planner.js - what to do about tonight. Pure module.

import { minuteOfDay, dateKey } from './sessions.js';

const MS_PER_MIN = 60000;

// auto  - repay about 1/5 of the debt, in 15-minute steps, at most +60 min
//         (beyond an hour mostly buys shallow sleep).
// fixed - the same nightly amount until the debt is gone.
export function repaymentExtraMin(debtMin, { mode = 'auto', fixedMin = 30 } = {}) {
  if (debtMin <= 0) return 0;
  const extra = mode === 'fixed'
    ? Math.max(0, Math.round(fixedMin / 5) * 5)
    : Math.max(0, Math.min(60, Math.round(debtMin / 5 / 15) * 15));
  return Math.min(extra, Math.round(debtMin));
}

// Circular mean of recent wake times, as minute-of-day.
function meanWakeMin(nights, count = 7) {
  const wakes = nights
    .slice(0, count)
    .filter((n) => n.mainSession)
    .map((n) => minuteOfDay(new Date(n.mainSession.end)));
  if (wakes.length === 0) return null;
  let x = 0;
  let y = 0;
  for (const m of wakes) {
    const a = (m / 1440) * 2 * Math.PI;
    x += Math.cos(a);
    y += Math.sin(a);
  }
  return ((Math.atan2(y, x) / (2 * Math.PI)) * 1440 + 1440) % 1440;
}

const atMinute = (day, offset, min) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset, 0, Math.round(min));

// If you are still up after midnight, "tonight" is the night you are in, so
// the next wake is later today. That holds until you have slept, or until
// less than this much of the night is left.
const STILL_UP_MIN = 180;

export function resolveWakeTarget({ nights = [], settings = {}, now = new Date() } = {}) {
  const mean = meanWakeMin(nights);
  const [min, source] = settings.wakeTargetMin != null
    ? [settings.wakeTargetMin, 'setting']
    : mean != null ? [mean, 'history'] : [7 * 60, 'default'];
  const today = atMinute(now, 0, min);
  const main = nights[0]?.mainSession;
  const sleptToday = Boolean(main) && dateKey(main.end) === dateKey(now);
  const stillUp = !sleptToday && today - now >= STILL_UP_MIN * MS_PER_MIN;
  return { wakeTarget: stillUp ? today : atMinute(now, 1, min), source };
}

export function bedtimePlan({ nights = [], settings = {}, debtMin = 0, now = new Date() } = {}) {
  const needMin = settings.needMin ?? 480;
  const { wakeTarget, source } = resolveWakeTarget({ nights, settings, now });
  const mode = settings.repayMode ?? 'auto';
  const extraMin = repaymentExtraMin(debtMin, { mode, fixedMin: settings.repayFixedMin ?? 30 });
  const sleepMin = needMin + extraMin;
  const bedtime = new Date(wakeTarget.getTime() - sleepMin * MS_PER_MIN);
  const caffeineCutoff = new Date(bedtime.getTime() - (settings.caffeineGapMin ?? 600) * MS_PER_MIN);
  return { wakeTarget, wakeSource: source, extraMin, sleepMin, bedtime, caffeineCutoff, repayBasis: mode };
}

// The nap window is what is left of the afternoon dip.
export function napWindow({ dip, now = new Date(), maxNapMin = 90, minSlotMin = 30 } = {}) {
  if (!dip) return null;
  const start = Math.max(dip.start.getTime(), now.getTime());
  const free = (dip.end.getTime() - start) / MS_PER_MIN;
  if (free < minSlotMin) return null;
  const durationMin = Math.round(Math.min(maxNapMin, free));
  return { start: new Date(start), end: new Date(start + durationMin * MS_PER_MIN), durationMin };
}
