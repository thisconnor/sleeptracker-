// views.js - DOM rendering for every screen. Interactive elements carry
// data-action attributes; main.js owns state and dispatches the actions.

import { icons, icon } from './icons.js';
import {
  countUp, drawIn, sweepGauge, replayEntrance, revealCards, motionReady,
} from './anim.js';
import { moonSea } from './scenes.js';
import {
  gaugeSVG, energyCurveSVG, durationBarsSVG, debtTrendSVG, sleepTimesSVG,
  stagebarHTML, attachChartTooltips, fmtDur, fmtClock,
} from './charts.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export { fmtDur, fmtClock };

export function injectIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    el.innerHTML = icons[el.dataset.icon] ?? '';
  }
}

// ---------------------------------------------------------------- shell

export function showSplash(on) {
  $('splash').style.display = on ? '' : 'none';
}

// Exactly one of these is on screen: the app, the lock, or a problem.
export function showScreen(name) {
  for (const id of ['app', 'lock', 'problem']) $(id).hidden = id !== name;
  const scene = $('lock-scene');
  if (name !== 'app' && !scene.innerHTML) {
    scene.innerHTML = `<div class="scene on">${moonSea()}</div><div class="scene-vignette"></div>`;
  }
  scene.hidden = name === 'app';
}

export function lockError(msg) {
  $('lock-error').textContent = msg ?? '';
  $('lock-error').hidden = !msg;
}

export function showProblem(title, text) {
  $('problem-title').textContent = title;
  $('problem-text').textContent = text;
  showScreen('problem');
}

const VIEW_TITLES = {
  today: () => 'Today',
  sleep: () => 'Sleep',
  trends: () => 'Trends',
  settings: () => 'Settings',
};

export function switchView(view, subtitle = '') {
  for (const sec of document.querySelectorAll('.view')) {
    sec.hidden = sec.id !== `view-${view}`;
  }
  for (const tab of document.querySelectorAll('.tabbar .tab')) {
    tab.classList.toggle('active', tab.dataset.view === view);
  }
  $('view-title').textContent = VIEW_TITLES[view]?.() ?? 'Sleep';
  $('view-subtitle').textContent = subtitle;
  const active = $(`view-${view}`);
  active.classList.remove('view-enter');
  void active.offsetWidth;
  active.classList.add('view-enter');
  if (!revealCards(active)) replayEntrance(active);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

export function setTopbar(view, vm, state) {
  const side = $('topbar-side');
  if (view === 'today' && state.isDemo) {
    side.innerHTML = `<button class="btn small" data-action="exit-demo">Exit demo</button>`;
  } else {
    side.innerHTML = '';
  }
}

let toastTimer = null;
export function toast(msg, kind = 'ok') {
  const el = $('toast');
  el.textContent = msg;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

// Today's header: salutation as the title, quip across from the date.
export function setHeaderGreeting({ salutation, quip } = {}) {
  if (salutation) $('view-title').textContent = salutation;
  const el = $('quip');
  el.textContent = quip ?? '';
  el.hidden = !quip;
}

export function greetingSubtitle(now, freshness) {
  let s = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  if (freshness) {
    const sameDay = freshness.toDateString() === now.toDateString();
    s += ` · data through ${sameDay ? fmtClock(freshness) : freshness.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
  }
  return s;
}

// ---------------------------------------------------------------- today

export function renderToday(vm) {
  // hero: debt - the zone drives the card's whole treatment (aura color,
  // number gradient, pulse at the extremes)
  const hero = $('debt-hero');
  hero.classList.remove('zone-good', 'zone-moderate', 'zone-high', 'zone-zero');
  hero.classList.add(vm.debtMin < 60 ? 'zone-zero' : `zone-${vm.zone}`);
  const debtH = vm.debtMin / 60;
  countUp($('debt-number'), debtH, (v) => `${v.toFixed(1)}h`);
  const zoneText = { good: 'In the good zone', moderate: 'Moderate debt', high: 'High debt' };
  const zoneEl = $('debt-zone');
  zoneEl.textContent = zoneText[vm.zone];
  zoneEl.className = `zone-label ${vm.zone}`;
  $('gauge').innerHTML = gaugeSVG(debtH);
  const sweep = $('gauge').querySelector('[data-sweep]');
  if (sweep) sweepGauge(sweep, Number(sweep.dataset.sweep));

  const delta = $('debt-delta');
  const diffH = (vm.debtMin - vm.prevDebtMin) / 60;
  if (Number.isFinite(diffH) && Math.abs(diffH) >= 0.05) {
    delta.hidden = false;
    delta.innerHTML = diffH < 0
      ? `▾ ${Math.abs(diffH).toFixed(1)}h since yesterday`
      : `▴ ${diffH.toFixed(1)}h since yesterday`;
    delta.classList.toggle('good-text', diffH < 0);
  } else {
    delta.hidden = true;
  }

  $('energy-chip').innerHTML = `<span class="dot-glow"></span> Energy potential ${vm.energy}`;
  const streak = $('streak-chip');
  if (vm.streaks && vm.streaks.current >= 2) {
    streak.hidden = false;
    streak.innerHTML = `${icons.flame} ${vm.streaks.current}-night streak${
      vm.streaks.best > vm.streaks.current ? ` <span class="sub">· best ${vm.streaks.best}</span>` : ''}`;
  } else {
    streak.hidden = true;
  }
  const missing = $('missing-chip');
  missing.hidden = vm.missingCount === 0;
  if (vm.missingCount > 0) {
    missing.innerHTML = `${vm.confident ? `${vm.missingCount} of 14 nights missing` : `Rough guess: ${vm.known} of 14 nights so far`}`;
  }

  renderTonight(vm);
  renderEnergy(vm);
  renderLastNight(vm);

  $('history-chart').innerHTML = durationBarsSVG(vm.nights14, vm.needMin);
  attachChartTooltips($('history-chart'));

  $('data-note').textContent = vm.isDemo ? 'Demo data, not your sleep.' : '';
  $('data-note').hidden = !vm.isDemo;
}

function renderTonight(vm) {
  const { plan, schedule } = vm;
  const caffeinePassed = vm.now > plan.caffeineCutoff;
  const wakeSourceText = {
    setting: 'your target',
    history: 'usual wake',
    default: 'default',
  }[plan.wakeSource];

  $('tonight-grid').innerHTML = `
    <div class="tonight-tile">
      ${icon('moon')}
      <div class="tile-value">${fmtClock(plan.bedtime)}</div>
      <div class="tile-label">bedtime${plan.extraMin > 0 ? ` · +${plan.extraMin}m repay` : ''}</div>
    </div>
    <div class="tonight-tile ${caffeinePassed ? 'passed' : ''}">
      ${icon('coffee')}
      <div class="tile-value">${fmtClock(plan.caffeineCutoff)}</div>
      <div class="tile-label">${caffeinePassed ? 'caffeine cutoff · passed' : 'last caffeine'}</div>
    </div>
    <div class="tonight-tile">
      ${icon('target')}
      <div class="tile-value">${fmtClock(plan.wakeTarget)}</div>
      <div class="tile-label">wake · ${wakeSourceText}</div>
    </div>`;

  const mel = schedule.zones.find((z) => z.id === 'melatonin');
  const parts = [];
  const wakeAt = fmtClock(plan.wakeTarget);
  const late = (vm.now - plan.bedtime) / 60000;
  if (late > 15 && vm.now < plan.wakeTarget) {
    parts.push(`That bedtime has passed. Asleep now, you'd get ${fmtDur((plan.wakeTarget - vm.now) / 60000)} before ${wakeAt}.`);
  } else if (plan.extraMin > 0) {
    parts.push(`${fmtDur(plan.sleepMin)} before a ${wakeAt} wake. That includes ${plan.extraMin} min to pay down debt.`);
  } else {
    parts.push(`${fmtDur(plan.sleepMin)} before a ${wakeAt} wake keeps you level.`);
  }
  if (mel) parts.push(`Melatonin window ${fmtClock(mel.start)}–${fmtClock(mel.end)}.`);
  $('tonight-note').textContent = parts.join(' ');
}

function renderEnergy(vm) {
  const { schedule, napSlot, now } = vm;
  const dip = schedule.zones.find((z) => z.id === 'dip');
  $('energy-chart').innerHTML = energyCurveSVG({
    points: schedule.points, zones: schedule.zones, now, napSlot,
  });
  drawIn($('energy-chart').querySelector('.curve-line'));
  attachChartTooltips($('energy-chart'));
  $('wake-line').textContent = `${schedule.wakeIsReal ? 'woke' : 'est. wake'} ${fmtClock(schedule.wake)}`;

  const upcoming = schedule.zones.filter((z) => z.end > now).slice(0, 3);
  const list = $('zones-list');
  let html = upcoming.map((z) => {
    const cls = z.id === 'melatonin' ? 'melatonin' : ['dip', 'inertia', 'windDown'].includes(z.id) ? 'dim' : '';
    const live = z.start <= now ? ' · now' : '';
    return `<li><span class="zone-dot ${cls}"></span>${z.label}${live}
      <span class="when">${fmtClock(z.start)} – ${fmtClock(z.end)}</span></li>`;
  }).join('');
  if (napSlot && napSlot.end > now && dip) {
    html += `<li class="nap-line">${icon('nap')}Best nap window
      <span class="when">${fmtClock(napSlot.start)} – ${fmtClock(napSlot.end)}</span></li>`;
  }
  if (!html) html = `<li><span class="zone-dot dim"></span>Past bedtime, tomorrow's schedule appears in the morning.</li>`;
  list.innerHTML = html;
}

function renderLastNight(vm) {
  const night = vm.nights14.find((n) => n.hasData);
  const dateEl = $('lastnight-date');
  const body = $('lastnight-body');
  if (!night) {
    dateEl.textContent = '';
    body.innerHTML = `<p class="sub">Nothing from your Fitbit yet. Wear it tonight and it will show up here in the morning.</p>`;
    return;
  }
  const isToday = night === vm.nights14[0];
  dateEl.textContent = isToday
    ? ''
    : `latest: ${night.date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}`;

  const main = night.mainSession ?? night.naps[0];
  const pct = Math.min(100, (night.totalMin / vm.needMin) * 100);
  const met = night.totalMin >= vm.needMin;

  const chips = [];
  if (main?.efficiency != null) chips.push(`${Math.round(main.efficiency * 100)}% efficient`);
  for (const nap of night.naps) chips.push(`nap ${fmtDur(nap.asleepMin)} · ${fmtClock(new Date(nap.start))}`);
  if (main?.row?.source === 'seed') chips.push('from RISE');

  body.innerHTML = `
    <div class="ln-main">
      <span class="big-number md">${fmtDur(night.totalMin)}</span>
      <span class="sub">of ${fmtDur(vm.needMin)} need${met ? ' · met' : ''}</span>
    </div>
    <div class="progress"><div class="progress-fill" style="width:${pct.toFixed(1)}%"></div></div>
    ${main ? `
    <div class="ln-times">
      <span>${icon('moon')} ${fmtClock(new Date(main.start))}</span>
      <span>${icon('sun')} ${fmtClock(new Date(main.end))}</span>
    </div>` : ''}
    ${chips.length ? `<div class="ln-chips">${chips.map((c) => `<span class="chip dim">${c}</span>`).join('')}</div>` : ''}
    ${main?.hasStages ? stagebarHTML(main.stages) : ''}`;
}

// ---------------------------------------------------------------- sleep

export function renderSleepLog(vm, visibleCount = 4) {
  const nights = vm.nights14;
  const withData = nights.filter((n) => n.hasData);
  const avg = withData.length
    ? withData.reduce((t, n) => t + n.totalMin, 0) / withData.length
    : 0;
  $('log-summary').innerHTML = `
    <span class="chip">${withData.length} of 14 nights</span>
    ${withData.length ? `<span class="chip">avg ${fmtDur(avg)}</span>` : ''}
    ${vm.isDemo ? '<span class="chip dim">demo</span>' : ''}`;

  const shown = nights.slice(0, visibleCount);
  const hidden = nights.length - shown.length;
  const moreBtn = hidden > 0
    ? `<button class="btn show-more" data-action="log-more">${icons.chevronDown} Show ${hidden} more night${hidden === 1 ? '' : 's'}</button>`
    : nights.length > 4
      ? `<button class="btn show-more" data-action="log-less">Show fewer</button>`
      : '';

  $('log-list').innerHTML = shown.map((night) => {
    const day = night.date.toLocaleDateString([], { weekday: 'short' });
    const date = night.date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    const isToday = night === nights[0];

    const pills = night.hasData
      ? night.sessions.map((s) => {
        const label = s.isNap
          ? `${icons.nap} ${fmtClock(new Date(s.start))} · ${fmtDur(s.asleepMin)}`
          : `${icons.moon} ${fmtClock(new Date(s.start))} – ${fmtClock(new Date(s.end))}`;
        return `<span class="pill">${label}</span>`;
      }).join('')
      : '<span class="sub">no data</span>';

    return `
      <article class="card log-night ${night.hasData ? '' : 'empty'}">
        <div class="log-date">
          <span class="log-day">${isToday ? 'Last night' : day}</span>
          <span class="sub">${date}</span>
        </div>
        <div class="log-body">
          <div class="log-total">${night.hasData ? fmtDur(night.totalMin) : '-'}
            ${night.hasData && night.totalMin >= vm.needMin ? `<span class="ok">${icons.check}</span>` : ''}
          </div>
          <div class="log-pills">${pills}</div>
        </div>
      </article>`;
  }).join('') + moreBtn;
}

// --------------------------------------------------------------- trends

// RISE-style "every night" list: exact bed/wake times and that morning's
// debt reading, in Detailed mode only.
function renderTrendData(vm, nights, series, advanced, rowsExpanded) {
  const card = $('trend-data-card');
  const withData = nights
    .map((n, i) => ({ n, debt: series[i] }))
    .filter(({ n }) => n.hasData);
  if (!advanced || withData.length === 0) { card.hidden = true; return; }
  card.hidden = false;

  const limit = rowsExpanded ? withData.length : Math.min(7, withData.length);
  const rows = withData.slice(0, limit).map(({ n, debt }) => {
    const main = n.mainSession ?? n.naps[0];
    const isToday = n === vm.nightsLong[0];
    const label = isToday
      ? 'Last night'
      : n.date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const times = main
      ? `${fmtClock(new Date(main.start))} – ${fmtClock(new Date(main.end))}`
      : '-';
    const napNote = n.naps.length && n.mainSession
      ? ` <span class="nl-nap">+${fmtDur(n.naps.reduce((t, s) => t + s.asleepMin, 0))} nap</span>`
      : '';
    const inner = `
      <span class="nl-when"><strong>${label}</strong><span class="sub">${times}${napNote}</span></span>
      <span class="nl-nums">
        <span class="nl-slept">${fmtDur(n.totalMin)}</span>
        <span class="nl-debt ${debt <= 300 ? 'good-text' : 'error'}">${(debt / 60).toFixed(1)}h debt</span>
      </span>`;
    return `<div class="night-row">${inner}</div>`;
  }).join('');

  const more = withData.length > limit
    ? `<button class="btn show-more" data-action="trend-rows-more">${icons.chevronDown} Show all ${withData.length} nights</button>`
    : rowsExpanded && withData.length > 7
      ? `<button class="btn show-more" data-action="trend-rows-less">Show fewer</button>`
      : '';
  $('trend-data').innerHTML = rows + more;
}

export function renderTrends(vm, rangeDays, detail = 'clean', rowsExpanded = false) {
  for (const b of document.querySelectorAll('#trend-range button')) {
    b.classList.toggle('active', Number(b.dataset.range) === rangeDays);
  }
  for (const b of document.querySelectorAll('#trend-detail button')) {
    b.classList.toggle('active', b.dataset.detail === detail);
  }
  const advanced = detail === 'advanced';
  // Trim the window to where data actually exists (min two weeks) so a
  // young log doesn't render 90 days of emptiness.
  let nights = vm.nightsLong.slice(0, rangeDays);
  let lastIdx = -1;
  nights.forEach((n, i) => { if (n.hasData) lastIdx = i; });
  nights = nights.slice(0, Math.max(14, lastIdx + 1));
  const series = vm.seriesLong.slice(0, nights.length);
  const withData = nights.filter((n) => n.hasData);
  const avg = withData.length ? withData.reduce((t, n) => t + n.totalMin, 0) / withData.length : 0;
  const avgDebt = series.reduce((t, v) => t + v, 0) / Math.max(1, series.length);

  $('trend-stats').innerHTML = `
    <div class="stat"><span class="stat-v">${withData.length ? fmtDur(avg) : '-'}</span><span class="stat-l">avg sleep</span></div>
    <div class="stat"><span class="stat-v">${(avgDebt / 60).toFixed(1)}h</span><span class="stat-l">avg debt</span></div>
    <div class="stat"><span class="stat-v">${withData.length}<span class="stat-dim">/${nights.length}</span></span><span class="stat-l">nights logged</span></div>`;

  $('trend-debt').innerHTML = debtTrendSVG(series, nights, { detail: advanced });
  drawIn($('trend-debt').querySelector('.curve-line'), 700);
  attachChartTooltips($('trend-debt'));

  $('trend-duration').innerHTML = durationBarsSVG(nights, vm.needMin, {
    labelEvery: nights.length > 30 ? 14 : nights.length > 14 ? 5 : 1,
    detail: advanced,
  });
  attachChartTooltips($('trend-duration'));

  $('trend-times').innerHTML = sleepTimesSVG(nights, { detail: advanced });
  attachChartTooltips($('trend-times'));
  $('consistency-chip').textContent = vm.consistency ? `${vm.consistency.score} / 100` : 'needs more nights';

  renderTrendData(vm, nights, series, advanced, rowsExpanded);
}

// ------------------------------------------------------------- settings

const clockFromMin = (min) => fmtClock(new Date(2026, 0, 1, 0, min));

// Settings live in config.json, because the widget is worked out on GitHub
// and has to use the same ones.
export function renderSettings({ settings: s, widget, isDemo }, vm) {
  const row = (label, value) =>
    `<div class="setting-row"><span>${label}</span><span class="setting-controls">${esc(value)}</span></div>`;
  $('settings-plan').innerHTML = [
    row('Sleep need', fmtDur(s.needMin)),
    row('Wake target', s.wakeTargetMin == null
      ? `your usual, about ${fmtClock(vm.plan.wakeTarget)}` : clockFromMin(s.wakeTargetMin)),
    row('Last caffeine', `${fmtDur(s.caffeineGapMin)} before bed`),
    row('Debt repayment', s.repayMode === 'fixed' ? `${fmtDur(s.repayFixedMin)} a night` : 'automatic, up to 1h a night'),
    row('Debt model', s.debtMode === 'plain' ? 'every night counts the same' : 'recent nights count more'),
  ].join('');

  const checked = widget?.at ? new Date(widget.at) : null;
  $('settings-sync').innerHTML = [
    row('Latest sleep', vm.freshness ? dayAndClock(vm.freshness) : 'none yet'),
    row('Last change', checked && !isDemo ? dayAndClock(checked) : isDemo ? 'demo' : 'unknown'),
    row('Google Health', isDemo ? 'demo' : widget?.problem ? 'needs attention' : 'connected'),
  ].join('');
}

const dayAndClock = (d) =>
  `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtClock(d)}`;

// One line above everything when the numbers can't be trusted as current.
export function renderAlert(text) {
  $('alert').textContent = text ?? '';
  $('alert').hidden = !text;
}
