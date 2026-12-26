// metrics.js - sleep debt, energy potential, need suggestion, consistency.
// Pure module: no DOM access.
//
// The debt model follows RISE's published methodology: a rolling 14-night
// window, exponentially weighted toward recent nights with weights e^(-i/7)
// (last night carries ~15% of the total), scaled so a uniform shortfall
// reads as its true cumulative hours. Naps repay debt (they're already in
// totalMin); oversleeping offsets it; the total is clamped at zero.

export const DEBT_GOOD_MAX_MIN = 5 * 60;
export const DEBT_MODERATE_MAX_MIN = 10 * 60;

// Below this many recorded nights out of 14, the number is a rough guess.
export const CONFIDENT_NIGHTS = 7;
export const knownNights = (nights) => nights.filter((n) => n.hasData).length;

// mode 'weighted' = last night counts in full and older nights fade (default);
// mode 'plain'    = every night counts in full.
//
// The fade gives last night about 15% of the total weight, as RISE does. The
// total is the faded sum itself, NOT scaled back up to 14 full nights: that
// scaling made one short night add more than twice the sleep that was lost,
// and read far above RISE for the same nights and the same sleep need.
//
// A night with no data is unknown, not perfect. With 7+ recorded nights,
// the gaps are assumed to look like the nights we do know. With fewer, that
// assumption is phased in, so one bad first night can't read as huge debt.
export function sleepDebtMin(nights, needMin, mode = 'weighted') {
  let owed = 0;
  let knownW = 0;
  let allW = 0;
  nights.forEach((n, i) => {
    const w = mode === 'plain' ? 1 : Math.exp(-i / 7);
    allW += w;
    if (!n.hasData) return;
    knownW += w;
    owed += w * (needMin - n.totalMin);
  });
  if (knownW === 0) return 0;
  const gapsTypical = owed * (allW / knownW);
  const trust = Math.min(1, knownNights(nights) / CONFIDENT_NIGHTS);
  return Math.max(0, trust * gapsTypical + (1 - trust) * owed);
}

export function debtZone(debtMin) {
  if (debtMin <= DEBT_GOOD_MAX_MIN) return 'good';
  if (debtMin <= DEBT_MODERATE_MAX_MIN) return 'moderate';
  return 'high';
}

// Debt as of each day in the window (for the trend line). Index matches
// nights[]: series[i] = debt computed the morning of nights[i].date, using
// a full 14-night window ending that day (nights beyond the data are
// treated as missing).
export function debtSeries(nights, needMin, mode = 'weighted', windowSize = 14) {
  return nights.map((_, i) => {
    const window = [];
    for (let j = 0; j < windowSize; j++) {
      window.push(nights[i + j] ?? { hasData: false, totalMin: 0 });
    }
    return sleepDebtMin(window, needMin, mode);
  });
}

// 0-100: every hour of debt costs 5 points, which is what RISE shows.
export function energyPotential(debtMin) {
  return Math.max(10, Math.round(100 - debtMin / 12));
}

// Consistency of sleep timing: circular std-dev of main-session midpoints
// (circular so midpoints straddling midnight average correctly).
// stddev 0 min -> 100, 60 min -> 50, >=120 min -> 0.
export function consistencyScore(nights) {
  const mids = nights
    .filter((n) => n.mainSession)
    .map((n) => n.mainSession.midMin);
  if (mids.length < 3) return null;
  let x = 0;
  let y = 0;
  for (const m of mids) {
    const a = (m / 1440) * 2 * Math.PI;
    x += Math.cos(a);
    y += Math.sin(a);
  }
  const r = Math.hypot(x, y) / mids.length;
  const stddevMin =
    r >= 1 ? 0 : (Math.sqrt(-2 * Math.log(Math.max(r, 1e-12))) / (2 * Math.PI)) * 1440;
  const score = Math.round(Math.max(0, Math.min(100, 100 - stddevMin / 1.2)));
  return { score, stddevMin };
}
