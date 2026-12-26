// demo.js - six weeks of made-up sleep for #demo and the tests. Pure module.

const MS_PER_MIN = 60000;

// Small deterministic PRNG so the demo looks the same every load.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const addMin = (d, m) => new Date(d.getTime() + m * MS_PER_MIN);

// Six weeks of store rows for the in-app demo. Weekends drift later and
// longer; one rough stretch three weeks back; occasional naps and gaps.
export function demoStoreRows(kind = 'watch', now = new Date(), days = 42) {
  const rnd = mulberry32(kind === 'iphone' ? 71 : 421);
  const rows = [];
  const push = (start, end, rowKind, stages = null, asleepMin = null) => {
    rows.push({
      id: `demo-${rows.length}`,
      start,
      end,
      kind: rowKind,
      asleepMin: Math.round(asleepMin ?? (end - start) / MS_PER_MIN),
      inBedMin: rowKind === 'sleep' ? Math.round((end - start) / MS_PER_MIN + 14) : null,
      stages,
      source: 'fitbit',
    });
  };

  for (let i = days - 1; i >= 0; i--) {
    if (i !== 0 && rnd() < 0.07) continue; // forgot to track
    const wakeDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const weekend = [0, 6].includes(wakeDay.getDay());
    const rough = i >= 19 && i <= 24; // a bad week, three weeks back
    let wakeMin = 6 * 60 + 35 + Math.floor(rnd() * 35) + (weekend ? 55 : 0);
    let durMin = 7 * 60 + 5 + Math.floor(rnd() * 75) + (weekend ? 35 : 0);
    if (rough) durMin -= 75 + Math.floor(rnd() * 40);
    if (i === 2) durMin += 65; // recent recovery oversleep
    const wake = addMin(wakeDay, wakeMin);
    const start = addMin(wake, -durMin);

    if (kind === 'watch') {
      const awake = 8 + Math.floor(rnd() * 14);
      const asleep = durMin - awake;
      push(start, wake, 'sleep', {
        core: Math.round(asleep * 0.55),
        deep: Math.round(asleep * 0.19),
        rem: Math.round(asleep * 0.26),
        awake,
      }, asleep);
    } else {
      push(start, wake, 'sleep', null, durMin - 5);
    }

    if ((rough && rnd() < 0.5) || rnd() < 0.12) {
      const napStart = addMin(wakeDay, 13 * 60 + 40 + Math.floor(rnd() * 90));
      push(napStart, addMin(napStart, 25 + Math.floor(rnd() * 35)), 'nap');
    }
  }
  return rows;
}
