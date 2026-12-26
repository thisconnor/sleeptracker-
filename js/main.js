// main.js - load, unlock, render. Read-only: the Fitbit is the only input.

import { dataUrls, REPO_URL } from './config.js';
import { open as openVault, looksLikeKey } from './vault.js';
import { rowFromJSON } from './store.js';
import { computeAll } from './compute.js';
import { consistencyScore } from './metrics.js';
import { demoStoreRows } from './demo.js';
import { pickGreeting } from './greeting.js';
import { celebrationFor } from './streaks.js';
import { dateKey } from './sessions.js';
import * as ui from './ui/views.js';
import { loadMotion, attachPressFeedback, dismissSplash, celebrate } from './ui/anim.js';

const $ = (id) => document.getElementById(id);
const KEY = 'sleepKey.v1';
const CACHE = 'sleepCache.v2';
const DETAIL = 'trendDetail.v1';
const CELEBRATED = 'celebrated.v1';

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const del = (k) => { try { localStorage.removeItem(k); } catch { /* private mode */ } };

const state = {
  settings: null,
  rows: [],
  widget: null,
  offline: false,
  isDemo: false,
  view: 'today',
  trendRange: 14,
  trendDetail: get(DETAIL) === 'advanced' ? 'advanced' : 'clean',
  trendRowsExpanded: false,
  logCount: 4,
  loadedAt: 0,
};

// ---------------------------------------------------------------- data

async function getJSON(url) {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github.raw+json, application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// The first address that answers wins. "Not there" is an answer.
async function getData(file) {
  let last;
  for (const url of dataUrls(file)) {
    try { return await getJSON(url); } catch (err) { last = err; }
  }
  throw last;
}

// The network copy, or the last one this phone saw. The cached copy is the
// same encrypted file, so nothing readable is left lying around.
async function download() {
  try {
    const [settings, box, widget] = await Promise.all([
      getJSON('./config.json'),
      getData('nights.json'),
      getData('widget.json'),
    ]);
    if (!settings) throw new Error('config.json is missing');
    if (box) set(CACHE, JSON.stringify({ settings, box, widget }));
    return { settings, box, widget, offline: false };
  } catch (err) {
    const cached = get(CACHE);
    if (cached) return { ...JSON.parse(cached), offline: true };
    throw err;
  }
}

async function load() {
  if (state.isDemo) return;
  let data;
  try { data = await download(); } catch {
    ui.showProblem('Can\u2019t reach your sleep data', 'GitHub isn\u2019t answering, or you\u2019re offline. Try again in a minute.');
    return;
  }
  if (!data.box) {
    ui.showProblem('No sleep data yet', 'The first Fitbit sync has not run. Once it has, your nights appear here.');
    return;
  }
  const key = get(KEY);
  if (!key) { ui.showScreen('lock'); return; }
  try {
    const { rows } = await openVault(data.box, key);
    Object.assign(state, {
      settings: data.settings, widget: data.widget, offline: data.offline,
      rows: rows.map(rowFromJSON), loadedAt: Date.now(),
    });
  } catch (err) {
    del(KEY);
    ui.showScreen('lock');
    ui.lockError(err.message);
    return;
  }
  ui.showScreen('app');
  switchView(state.view);
}

async function startDemo() {
  state.isDemo = true;
  state.settings = await getJSON('./config.json');
  state.rows = demoStoreRows('watch');
  ui.showScreen('app');
  switchView('today');
}

// -------------------------------------------------------------- render

function alertText(vm) {
  if (state.isDemo) return null;
  if (state.widget?.problem === 'auth') return 'Google Health needs you to approve access again. Until then, no new sleep will show up.';
  if (state.offline) return 'You\u2019re offline. These are the last numbers this phone saw.';
  if (state.widget?.problem) return 'Google Health isn\u2019t answering. It will be tried again every half hour.';
  const hours = vm.freshness ? (vm.now - vm.freshness) / 36e5 : 0;
  if (hours > 30) return `No sleep from your Fitbit since ${vm.freshness.toLocaleDateString([], { weekday: 'long' })}. Open Google Health to sync the band.`;
  return null;
}

function render() {
  const vm = {
    ...computeAll(state.rows, state.settings, new Date()),
    isDemo: state.isDemo,
  };
  ui.setTopbar(state.view, vm, state);
  $('view-subtitle').textContent = '';
  if (state.view === 'today') {
    $('view-subtitle').textContent = ui.greetingSubtitle(vm.now, vm.freshness);
    ui.setHeaderGreeting(pickGreeting({
      name: state.settings.name,
      now: vm.now,
      nights: vm.nights14,
      plan: vm.plan,
      schedule: vm.schedule,
      debtMin: vm.debtMin,
      needMin: vm.needMin,
    }));
    ui.renderAlert(alertText(vm));
    ui.renderToday(vm);
    maybeCelebrate(vm);
  } else {
    ui.setHeaderGreeting();
    if (state.view === 'sleep') ui.renderSleepLog(vm, state.logCount);
    if (state.view === 'trends') {
      vm.consistency = consistencyScore(vm.nightsLong.slice(0, state.trendRange));
      ui.renderTrends(vm, state.trendRange, state.trendDetail, state.trendRowsExpanded);
    }
    if (state.view === 'settings') ui.renderSettings(state, vm);
  }
}

function maybeCelebrate(vm) {
  if (state.isDemo || !vm.confident) return;
  const event = celebrationFor({ debtMin: vm.debtMin, streaks: vm.streaks, hasAnyData: vm.known > 0 });
  if (!event) return;
  const stamp = `${dateKey(vm.now)}:${event.id}`;
  if (get(CELEBRATED) === stamp) return;
  set(CELEBRATED, stamp);
  setTimeout(() => { celebrate($('debt-hero')); ui.toast(event.message); }, 650);
}

function switchView(view) {
  state.view = view;
  ui.switchView(view);
  render();
}

// -------------------------------------------------------------- events

const actions = {
  'try-demo': startDemo,
  'exit-demo': () => { history.replaceState(null, '', location.pathname); location.reload(); },
  retry: async () => {
    const before = state.loadedAt;
    await load();
    if (state.loadedAt > before) ui.toast(state.offline ? 'Still offline' : 'Up to date');
  },
  'forget-key': () => { del(KEY); del(CACHE); location.reload(); },
  'log-more': () => { state.logCount = 14; render(); },
  'log-less': () => { state.logCount = 4; render(); window.scrollTo({ top: 0 }); },
  'trend-rows-more': () => { state.trendRowsExpanded = true; render(); },
  'trend-rows-less': () => { state.trendRowsExpanded = false; render(); },
};

function exportData() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state.rows, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `sleep-${dateKey(new Date())}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function bindEvents() {
  document.addEventListener('click', (e) => {
    actions[e.target.closest('[data-action]')?.dataset.action]?.();
  });
  for (const tab of document.querySelectorAll('.tabbar .tab')) {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  }
  $('trend-range').addEventListener('click', (e) => {
    if (!e.target.dataset.range) return;
    state.trendRange = Number(e.target.dataset.range);
    render();
  });
  $('trend-detail').addEventListener('click', (e) => {
    if (!e.target.dataset.detail) return;
    state.trendDetail = e.target.dataset.detail;
    set(DETAIL, state.trendDetail);
    render();
  });
  $('lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('lock-key').value.trim();
    if (!looksLikeKey(key)) { ui.lockError('That doesn\u2019t look like your sleep key. It has 43 characters.'); return; }
    ui.lockError(null);
    set(KEY, key);
    $('lock-key').value = '';
    await load();
  });
  $('export-btn').addEventListener('click', exportData);
  $('edit-config').href = `${REPO_URL}/edit/main/config.json`;
  $('run-sync').href = `${REPO_URL}/actions/workflows/sync.yml`;
  // Coming back to the app: fresh clock at once, fresh data if it's been a while.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !state.settings || $('app').hidden) return;
    if (Date.now() - state.loadedAt > 10 * 60000) load(); else render();
  });
  setInterval(() => { if (!document.hidden && !$('app').hidden && state.view === 'today') render(); }, 5 * 60000);
}

async function boot() {
  ui.injectIcons();
  bindEvents();
  loadMotion();
  attachPressFeedback(document);
  try {
    if (location.hash === '#demo') await startDemo(); else await load();
  } catch (err) {
    console.error(err);
    ui.showProblem('Something broke', 'The app hit an error while opening. Try again in a minute.');
  } finally {
    dismissSplash($('splash')); // whatever happens, never hang on the moon
  }
}

boot();
