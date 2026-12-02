import { state, isAdmin, can } from '../state.js';
import { esc, toast, modal, avatarHTML } from '../utils.js';
import { openMatchCardFrom } from '../matchCard.js';

// ===== FIND A MATCH =====
// A player sets when they can play and how close a match they want, then
// presses Find a match; every hour the server pairs whoever is searching and
// books them a court. One obvious action at a time: the page is a headline
// and its buttons, and Configure settings swaps them for one question at a
// time in the same place. The club side sees who is searching and what was
// booked.

const PHOTO = '/assets/court-racquets.jpg';
const CREST = '/assets/WSRC_Logo_Grey%203.png';

// The tiles on the times question. Hours are start hours in club time;
// days are 0 = Monday.
const WD = [0, 1, 2, 3, 4];
const WE = [5, 6];
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const TIMES = [
  { id: 'early', label: 'Early mornings', sub: '6 - 9 am', days: WD, hours: span(6, 8), g: 'wd' },
  { id: 'morn', label: 'Mornings', sub: '9 - 11 am', days: WD, hours: span(9, 10), g: 'wd' },
  { id: 'lunch', label: 'Lunchtime', sub: '11 am - 2 pm', days: WD, hours: span(11, 13), g: 'wd' },
  { id: 'aft', label: 'Afternoons', sub: '2 - 5 pm', days: WD, hours: span(14, 16), g: 'wd' },
  { id: 'eve', label: 'Evenings', sub: '5 - 9 pm', days: WD, hours: span(17, 20), g: 'wd' },
  { id: 'late', label: 'Late evenings', sub: '9 - 11 pm', days: WD, hours: span(21, 22), g: 'wd' },
  { id: 'wkm', label: 'Mornings', sub: '6 am - 12 pm', days: WE, hours: span(6, 11), g: 'we' },
  { id: 'wka', label: 'Afternoons', sub: '12 - 5 pm', days: WE, hours: span(12, 16), g: 'we' },
  { id: 'wke', label: 'Evenings', sub: '5 - 9 pm', days: WE, hours: span(17, 20), g: 'we' },
  { id: 'wkl', label: 'Late evenings', sub: '9 - 11 pm', days: WE, hours: span(21, 22), g: 'we' },
];
const HOURS = span(6, 22);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const NOTICE = [[12, '12 hours'], [24, '24 hours'], [48, '2 days'], [72, '3 days']];

let fm = null;
let _instance = 0;
const _phone = () => window.matchMedia('(max-width: 768px)').matches;

const hourLabel = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
function hoursFor(presets) {
  const out = new Set();
  for (const t of TIMES) if (presets.includes(t.id)) for (const d of t.days) for (const h of t.hours) out.add(`${d}-${h}`);
  return out;
}
function whenText(date, time) {
  const d = new Date(`${date}T12:00:00`);
  const h = Number(String(time).split(':')[0]);
  const end = h + 1;
  const range = `${h % 12 || 12}-${end % 12 || 12} ${end < 12 || end === 24 ? 'am' : 'pm'}`;
  return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${range}`;
}

// ===== ENTRY =====
export function renderFindMatch() {
  _instance++;
  document.getElementById('pageTitle').textContent = 'Find a Match';
  document.getElementById('topbarActions').innerHTML = '';
  const content = document.getElementById('mainContent');
  content.classList.add('content--flush');
  if (isAdmin()) return _renderAdmin(content);
  fm = { status: 'loading', data: null, view: 'page', step: 0, draft: null, customOpen: false, day: 0, busy: false, returnTo: 'page' };
  content.innerHTML = '<div class="fm-page"><div class="modal-loading">Loading…</div></div>';
  _load();
}

async function _load() {
  const mine = _instance;
  try {
    const data = await window.api.getFindMatch();
    if (mine !== _instance) return;
    fm.data = data;
    fm.status = 'ok';
  } catch (e) {
    if (mine !== _instance) return;
    fm.status = 'error';
    fm.error = e.message;
  }
  _paint();
}

// ===== THE PLAYER'S PAGE =====
function _pageState() {
  const d = fm.data;
  if (!d.prefs) return 'locked';
  if (d.search) return 'searching';
  if (d.lastMatch) return 'found';
  return 'ready';
}

function _paint() {
  const content = document.getElementById('mainContent');
  if (!content || !fm) return;
  if (fm.status === 'error') {
    content.innerHTML = `<div class="fm-page"><p class="fm-error">${esc(fm.error || 'Could not load Find a Match.')}</p></div>`;
    return;
  }
  const setup = fm.view === 'setup';
  // The entrance plays when the step or state changes, not on every tap.
  const key = setup ? `setup-${fm.step}-${fm.customOpen}` : `page-${_pageState()}`;
  let inner = setup ? _setupHTML() : _stateHTML();
  if (key === fm.animKey) inner = inner.replace(/\bfm-in\b/g, '');
  fm.animKey = key;
  content.innerHTML = `
    <div class="fm-page${setup ? ' fm-page--setup' : ''}">
      <div class="fm-main">${inner}</div>
      <img class="fm-photo" src="${PHOTO}" alt="Racquets and a ball on a WSRC court">
    </div>`;
  _wire(content);
}

const ICON = {
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M9 9v12M15 9v12M3 15h18"/></svg>',
  sunrise: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3M4.6 9.6l1.6 1.6M19.4 9.6l-1.6 1.6M3 19h18M7 19a5 5 0 0 1 10 0"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  msg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H8l-4 4z"/></svg>',
};

function _stateHTML() {
  const s = _pageState();
  const d = fm.data;
  if (s === 'locked') {
    return `<div class="fm-state fm-in">
      <h1 class="fm-h1">Find a Match with a player at your level</h1>
      <button class="fm-big" disabled>${ICON.lock}Find a match</button>
      <button class="fm-big fm-big--outline" data-act="setup">${ICON.sliders}Configure settings</button>
    </div>`;
  }
  if (s === 'ready') {
    return `<div class="fm-state fm-in">
      <h1 class="fm-h1">Find a Match with a player at your level</h1>
      <button class="fm-big fm-big--primary" data-act="search"${fm.busy ? ' disabled' : ''}>${ICON.search}Find a match</button>
      <button class="fm-link" data-act="edit">${ICON.sliders}Configure settings</button>
    </div>`;
  }
  if (s === 'searching') {
    return `<div class="fm-state fm-state--center fm-in">
      <span class="fm-radar" aria-hidden="true"><span class="fm-ring"></span><span class="fm-ring fm-ring--2"></span><span class="fm-radar-dot">${ICON.search}</span></span>
      <h1 class="fm-h1" role="status">Finding your match…</h1>
      <p class="fm-sub">You can close this page. We'll email you when we find someone.</p>
      <button class="fm-plain" data-act="cancel"${fm.busy ? ' disabled' : ''}>Cancel search</button>
    </div>`;
  }
  // found
  const m = d.lastMatch;
  const me = state.currentUser?.playerId;
  const [a, b] = m.players[0].id === me ? m.players : [m.players[1], m.players[0]];
  return `<div class="fm-state fm-in">
    <div class="fm-vs">${avatarHTML({ name: a.name, photo_path: a.photo }, 'fm-avatar')}<span>VS</span>${avatarHTML({ name: b.name, photo_path: b.photo }, 'fm-avatar')}</div>
    <h1 class="fm-h1">You're playing ${esc(b.name)}</h1>
    <p class="fm-when">${esc(whenText(m.date, m.startTime))} · ${esc(m.courtName || '')}</p>
    <button class="fm-big fm-big--primary" data-act="search"${fm.busy ? ' disabled' : ''}>${ICON.search}Find another match</button>
    <button class="fm-link" data-act="profile" data-player-id="${b.id}">${ICON.person}See ${esc(b.name.split(' ')[0])}'s profile</button>
  </div>`;
}

// ===== SETUP: one question at a time =====
function _draftFromPrefs() {
  const p = fm.data.prefs;
  if (!p) return { presets: [], custom: false, hours: new Set(), range: null, notice: 24, courts: [] };
  return {
    presets: p.custom ? [] : [...p.presets],
    custom: p.custom,
    hours: new Set(p.hours),
    range: p.range,
    notice: p.noticeHours,
    courts: p.courts ? [...p.courts] : [],
  };
}

function _setupHTML() {
  const st = fm.step;
  const custom = st === 1 && fm.customOpen;
  const Q = { 1: custom ? 'Custom hours' : 'When do you usually play?', 2: 'Who do you want to play?', 3: 'Any favourite courts?', 4: 'How much notice do you need?' };
  const progress = st >= 1 && st <= 4
    ? `<div class="fm-progress" role="progressbar" aria-label="Setup progress" aria-valuemin="0" aria-valuemax="4" aria-valuenow="${st}"><span style="width:${st * 25}%"></span></div>`
    : '<span class="fm-progress-gap"></span>';
  const can = _canContinue();
  const label = st === 0 ? 'Get started' : custom ? 'Save hours' : st === 4 ? 'Finish' : st === 5 ? 'Find my first match' : 'Continue';
  const wide = st === 0 || st === 5 || _phone();
  return `<section class="fm-setup" aria-label="Set up Find a Match">
    <div class="fm-setup-top">${progress}<button class="fm-x" data-act="close-setup" aria-label="Close setup">${ICON.close}</button></div>
    ${st === 0 ? `<div class="fm-in"><span class="fm-crest"><img src="${CREST}" alt="WSRC"></span><h1 class="fm-h1 fm-h1--setup">Let's set up Find a Match</h1></div>` : ''}
    ${st >= 1 && st <= 4 ? `<div class="fm-qhead"><h1 class="fm-h2">${esc(Q[st])}</h1>${custom ? '<button class="fm-clear" data-act="clear-hours">Clear all</button>' : ''}</div>` : ''}
    ${st === 1 && !custom ? _timesHTML() : ''}
    ${custom ? (_phone() ? _phoneHoursHTML() : _gridHTML()) : ''}
    ${st === 2 ? _rangeHTML() : ''}
    ${st === 3 ? _courtsHTML() : ''}
    ${st === 4 ? _noticeHTML() : ''}
    ${st === 5 ? `<div class="fm-done fm-in"><span class="fm-done-check">${ICON.check}</span><h1 class="fm-h1 fm-h1--setup">You're all set</h1></div>` : ''}
    <div class="fm-actions">
      ${(st >= 2 && st <= 4) || custom ? `<button class="fm-back" data-act="back">${ICON.back}Back</button>` : ''}
      <button class="fm-cta${wide ? ' fm-cta--wide' : ''}" data-act="next"${can && !fm.busy ? '' : ' disabled'}>${st === 5 ? ICON.search : ''}${label}</button>
    </div>
  </section>`;
}

function _canContinue() {
  const d = fm.draft;
  if (fm.step === 1) return fm.customOpen || d.presets.length > 0 || (d.custom && d.hours.size > 0);
  if (fm.step === 2) return !!d.range;
  return true;
}

const _box = (on) => `<span class="fm-box${on ? ' is-on' : ''}" aria-hidden="true">${ICON.check}</span>`;
const _dot = (on) => `<span class="fm-dot${on ? ' is-on' : ''}" aria-hidden="true"><span></span></span>`;

function _timesHTML() {
  const d = fm.draft;
  const tile = (t) => {
    const on = !d.custom && d.presets.includes(t.id);
    return `<button class="fm-row fm-row--tile${on ? ' is-on' : ''}" aria-pressed="${on}" data-act="time" data-id="${t.id}">
      <span class="fm-row-text"><strong>${esc(t.label)}</strong><span>${esc(t.sub)}</span></span>${_box(on)}</button>`;
  };
  const customOn = d.custom && d.hours.size > 0;
  return `<div class="fm-in fm-times">
    <span class="fm-group" id="fmWd">Weekdays</span>
    <div class="fm-tiles" role="group" aria-labelledby="fmWd">${TIMES.filter((t) => t.g === 'wd').map(tile).join('')}</div>
    <span class="fm-group" id="fmWe">Weekends</span>
    <div class="fm-tiles" role="group" aria-labelledby="fmWe">${TIMES.filter((t) => t.g === 'we').map(tile).join('')}</div>
    <button class="fm-row fm-row--custom${customOn ? ' is-on' : ''}" data-act="open-custom">${ICON.grid}<strong>${customOn ? 'Custom hours set' : 'Custom hours'}</strong>${ICON.chev}</button>
  </div>`;
}

function _gridHTML() {
  const h = fm.draft.hours;
  const head = `<div class="fm-grid-row"><span></span>${DAYS.map((d) => `<span class="fm-grid-day">${d}</span>`).join('')}</div>`;
  const rows = HOURS.map((hr) => `<div class="fm-grid-row"><span class="fm-grid-hour">${hourLabel(hr)}</span>${
    DAYS.map((d, di) => `<button class="fm-cell${h.has(`${di}-${hr}`) ? ' is-on' : ''}" data-key="${di}-${hr}" aria-pressed="${h.has(`${di}-${hr}`)}" aria-label="${d} ${hourLabel(hr)}"></button>`).join('')}</div>`).join('');
  return `<div class="fm-in"><div class="fm-grid" role="group" aria-label="Weekly availability, by hour">${head}${rows}</div>
    <div class="fm-legend"><span><i class="is-on"></i>Free to play</span><span><i></i>Not free</span></div></div>`;
}

function _phoneHoursHTML() {
  const h = fm.draft.hours;
  const day = fm.day;
  const tabs = DAYS.map((d, di) => {
    const any = HOURS.some((hr) => h.has(`${di}-${hr}`));
    const sel = di === day;
    return `<button class="fm-tab${sel ? ' is-sel' : ''}" role="tab" aria-selected="${sel}" aria-label="${d}${any ? ', some hours picked' : ''}" data-act="day" data-day="${di}">
      <span>${d[0]}</span><i class="${any ? 'is-on' : ''}"></i>
      ${sel && di > 0 ? '<b class="fm-fillet fm-fillet--l"></b>' : ''}${sel && di < 6 ? '<b class="fm-fillet fm-fillet--r"></b>' : ''}</button>`;
  }).join('');
  const groups = [['Morning', 6, 11, ICON.sunrise], ['Afternoon', 12, 16, ICON.sun], ['Evening', 17, 22, ICON.moon]].map(([label, a, b, icon]) => `
    <div class="fm-hgroup" role="group" aria-label="${label}">
      <span class="fm-group fm-group--center">${icon}${label}</span>
      <div class="fm-chips">${span(a, b).map((hr) => {
        const on = h.has(`${day}-${hr}`);
        return `<button class="fm-chip${on ? ' is-on' : ''}" aria-pressed="${on}" data-key="${day}-${hr}">${hourLabel(hr)}</button>`;
      }).join('')}</div>
    </div>`).join('');
  return `<div class="fm-in"><div class="fm-tabs" role="tablist" aria-label="Day of the week">${tabs}</div>
    <div class="fm-panel${day === 0 ? ' fm-panel--first' : ''}${day === 6 ? ' fm-panel--last' : ''}" role="tabpanel" aria-label="Hours on ${DAYS[day]}">${groups}</div></div>`;
}

function _rangeHTML() {
  const d = fm.draft;
  const r = fm.data.rating;
  const b = fm.data.bands;
  const fmtR = (n) => Math.round(n).toLocaleString('en-US');
  const rows = [['close', 'Close to my level', b.close, fm.data.counts.close], ['wide', 'Wider range', b.wide, fm.data.counts.wide]].map(([id, title, band, count]) => {
    const on = d.range === id;
    return `<button class="fm-row${on ? ' is-on' : ''}" role="radio" aria-checked="${on}" data-act="range" data-id="${id}">
      ${_dot(on)}<span class="fm-row-text"><strong>${title}</strong><span>${r != null ? `Rated ${fmtR(r - band)} - ${fmtR(r + band)}` : `Within ${band} points of you`}</span></span>
      <span class="fm-count"><strong>${count}</strong><span>players</span></span></button>`;
  }).join('');
  return `<div class="fm-in fm-rows" role="radiogroup" aria-label="Who you want to play">${rows}</div>`;
}

function _courtsHTML() {
  const d = fm.draft;
  const any = !d.courts.length;
  const courts = fm.data.courts.map((c) => {
    const on = d.courts.includes(c.id);
    const num = String(c.name).replace(/^court\s*/i, '');
    return `<button class="fm-row fm-row--court${on ? ' is-on' : ''}" aria-pressed="${on}" aria-label="${esc(c.name)}" data-act="court" data-id="${c.id}"><span>Court</span><strong>${esc(num)}</strong></button>`;
  }).join('');
  return `<div class="fm-in fm-rows">
    <button class="fm-row${any ? ' is-on' : ''}" role="radio" aria-checked="${any}" data-act="court-any">${_dot(any)}<strong>No preference</strong></button>
    <div class="fm-courts" role="group" aria-label="Favourite courts">${courts}</div>
  </div>`;
}

function _noticeHTML() {
  const d = fm.draft;
  return `<div class="fm-in fm-notice" role="radiogroup" aria-label="Booking notice">${NOTICE.map(([h, label]) => {
    const on = d.notice === h;
    return `<button class="fm-row fm-row--notice${on ? ' is-on' : ''}" role="radio" aria-checked="${on}" data-act="notice" data-id="${h}">${_dot(on)}<strong>${label}</strong></button>`;
  }).join('')}</div>`;
}

// ===== EVENTS =====
let _painting = null;
function _wire(root) {
  root.querySelector('.fm-page')?.addEventListener('click', _onClick);
  const grid = root.querySelector('.fm-grid');
  if (grid) {
    grid.addEventListener('pointerdown', (e) => {
      const cell = e.target.closest('.fm-cell');
      if (!cell) return;
      e.preventDefault();
      const on = !fm.draft.hours.has(cell.dataset.key);
      _painting = on;
      _setCell(cell, on);
    });
    grid.addEventListener('pointerover', (e) => {
      if (_painting === null) return;
      const cell = e.target.closest('.fm-cell');
      if (cell) _setCell(cell, _painting);
    });
    grid.addEventListener('keydown', (e) => {
      const cell = e.target.closest('.fm-cell');
      if (cell && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); _setCell(cell, !fm.draft.hours.has(cell.dataset.key)); }
    });
  }
}
window.addEventListener('pointerup', () => { _painting = null; });

function _setCell(cell, on) {
  const k = cell.dataset.key;
  if (on) fm.draft.hours.add(k); else fm.draft.hours.delete(k);
  cell.classList.toggle('is-on', on);
  cell.setAttribute('aria-pressed', String(on));
}

async function _onClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.disabled) return;
  const act = btn.dataset.act;
  const d = fm.draft;
  switch (act) {
    case 'setup':
      fm.draft = _draftFromPrefs(); fm.view = 'setup'; fm.step = 0; fm.customOpen = false; fm.returnTo = 'page'; break;
    case 'edit':
      fm.draft = _draftFromPrefs(); fm.view = 'setup'; fm.step = 1; fm.customOpen = false; fm.returnTo = 'page'; break;
    case 'close-setup':
      fm.view = 'page'; break;
    case 'search': return _search();
    case 'cancel': return _cancel();
    case 'profile': window.openPlayerProfile?.(Number(btn.dataset.playerId)); return;
    case 'time': {
      const id = btn.dataset.id;
      if (d.custom) { d.custom = false; d.presets = []; }
      d.presets = d.presets.includes(id) ? d.presets.filter((x) => x !== id) : [...d.presets, id];
      d.hours = hoursFor(d.presets);
      break;
    }
    case 'open-custom':
      if (!d.custom) d.hours = hoursFor(d.presets);
      fm.customBefore = new Set(d.hours);
      fm.customOpen = true; fm.day = 0; break;
    case 'clear-hours':
      d.hours = new Set(); break;
    case 'day':
      fm.day = Number(btn.dataset.day); break;
    case 'range':
      d.range = btn.dataset.id; break;
    case 'court-any':
      d.courts = []; break;
    case 'court': {
      const id = Number(btn.dataset.id);
      d.courts = d.courts.includes(id) ? d.courts.filter((x) => x !== id) : [...d.courts, id];
      break;
    }
    case 'notice':
      d.notice = Number(btn.dataset.id); break;
    case 'back':
      if (fm.customOpen) { d.hours = fm.customBefore || d.hours; fm.customOpen = false; } else fm.step = Math.max(0, fm.step - 1);
      break;
    case 'next': return _next();
    default:
      return;
  }
  _paint();
}

// A phone's hour chips carry no data-act of their own; route them here.
document.addEventListener('click', (e) => {
  const chip = e.target.closest('.fm-chip');
  if (!chip || !fm || fm.view !== 'setup') return;
  const k = chip.dataset.key;
  if (fm.draft.hours.has(k)) fm.draft.hours.delete(k); else fm.draft.hours.add(k);
  chip.classList.toggle('is-on');
  chip.setAttribute('aria-pressed', String(fm.draft.hours.has(k)));
  const tab = document.querySelector('.fm-tab.is-sel i');
  if (tab) tab.classList.toggle('is-on', HOURS.some((hr) => fm.draft.hours.has(`${fm.day}-${hr}`)));
});

async function _next() {
  const d = fm.draft;
  if (fm.step === 1 && fm.customOpen) {
    // Saving an empty week drops custom hours and asks for a pick again.
    d.custom = d.hours.size > 0;
    if (d.custom) d.presets = [];
    fm.customOpen = false;
    return _paint();
  }
  if (fm.step === 4) {
    fm.busy = true; _paint();
    try {
      fm.data = await window.api.saveFindMatchPrefs({
        presets: d.presets, custom: d.custom, hours: [...d.hours], range: d.range, noticeHours: d.notice, courts: d.courts,
      });
      fm.busy = false;
      if (fm.data.search || fm.data.lastMatch || fm.firstDone) {
        fm.view = 'page';
        toast('Settings saved', 'success');
      } else {
        fm.step = 5;
      }
    } catch (e) {
      fm.busy = false;
      toast(e.message || 'Could not save your settings.', 'error');
    }
    return _paint();
  }
  if (fm.step === 5) { fm.view = 'page'; fm.firstDone = true; return _search(); }
  fm.step += 1;
  _paint();
}

async function _search() {
  fm.busy = true; _paint();
  try {
    fm.data = await window.api.startFindMatch();
  } catch (e) {
    toast(e.message || 'Could not start a search.', 'error');
  }
  fm.busy = false;
  _paint();
}

async function _cancel() {
  fm.busy = true; _paint();
  try {
    fm.data = await window.api.cancelFindMatch();
    fm.data.lastMatch = null;
  } catch (e) {
    toast(e.message || 'Could not cancel the search.', 'error');
  }
  fm.busy = false;
  _paint();
}

// ===== THE CLUB'S VIEW =====
let ad = null;
function _renderAdmin(content) {
  document.getElementById('pageTitle').textContent = 'Find a Match';
  ad = { tab: 'searching', searching: null, matches: null, q: '', status: 'all', page: 1, sel: null };
  content.classList.remove('content--flush');
  content.innerHTML = '<div class="fma"><div class="modal-loading">Loading…</div></div>';
  _adminLoad();
}

async function _adminLoad() {
  const mine = _instance;
  try {
    if (ad.tab === 'searching') ad.searching = await window.api.famSearching();
    else ad.matches = await window.api.famMatches({ q: ad.q, status: ad.status, page: ad.page });
  } catch (e) {
    if (mine !== _instance) return;
    ad.error = e.message;
  }
  if (mine !== _instance) return;
  _adminPaint();
}

const _waited = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} ${Math.round(h) === 1 ? 'hour' : 'hours'}` : `${Math.round(h / 24)} days`);
const _rangeName = (r) => (r === 'wide' ? 'Wider' : 'Close');
function _timesSummary(p) {
  if (!p) return '';
  if (p.custom) return `Custom hours (${p.hours.length} a week)`;
  return p.presets.map((id) => {
    const t = TIMES.find((x) => x.id === id);
    return t ? `${t.g === 'we' ? 'Weekend ' : ''}${t.label.toLowerCase()}` : id;
  }).join(', ').replace(/^./, (c) => c.toUpperCase());
}

function _adminPaint() {
  const content = document.getElementById('mainContent');
  if (!content || !ad) return;
  if (ad.error) { content.innerHTML = `<div class="fma"><p class="fm-error">${esc(ad.error)}</p></div>`; return; }
  if (ad.sel) { content.innerHTML = `<div class="fma">${_adminPlayerHTML(ad.sel)}</div>`; return _adminWire(content); }
  const tabs = [['searching', 'Searching', ad.searching?.length], ['matches', 'Matches', ad.matches?.total]].map(([id, label, n]) =>
    `<button class="fma-tab${ad.tab === id ? ' is-sel' : ''}" role="tab" aria-selected="${ad.tab === id}" data-tab="${id}">${label}${n != null ? ` <span>${n}</span>` : ''}</button>`).join('');
  const fade = !ad.painted;
  ad.painted = true;
  content.innerHTML = `<div class="fma${fade ? ' fm-in' : ''}">
    <div class="fma-tabs" role="tablist" aria-label="Find a Match">${tabs}</div>
    ${ad.tab === 'searching' ? _adminSearchingHTML() : _adminMatchesHTML()}
  </div>`;
  _adminWire(content);
}

function _adminSearchingHTML() {
  const list = ad.searching;
  if (!list) return '<div class="modal-loading">Loading…</div>';
  if (!list.length) return '<div class="fma-card"><p class="fma-empty">Nobody is searching right now.</p></div>';
  return `<div class="fma-card">${list.map((p, i) => `
    <button class="fma-row" data-open-player="${i}">
      ${avatarHTML({ name: p.name, photo_path: p.photo }, 'fma-avatar')}
      <span class="fma-main"><strong>${esc(p.name)}</strong><span>Rating ${p.rating ?? '-'} · ${_rangeName(p.prefs?.range)}</span></span>
      <span class="fma-meta">Waiting ${_waited(p.waitedHours)}</span>${ICON.chev}
    </button>`).join('')}</div>`;
}

function _adminMatchesHTML() {
  const m = ad.matches;
  const chips = [['all', 'All'], ['upcoming', 'Upcoming'], ['played', 'Played'], ['cancelled', 'Cancelled']].map(([id, label]) =>
    `<button class="fma-chip${ad.status === id ? ' is-sel' : ''}" aria-pressed="${ad.status === id}" data-status="${id}">${label}</button>`).join('');
  const rows = !m ? '<div class="modal-loading">Loading…</div>' : !m.rows.length ? '<p class="fma-empty">No matches found.</p>' : m.rows.map((r) => {
    const d = new Date(`${r.date}T12:00:00`);
    return `<button class="fma-row" data-open-match="${r.id}">
      <span class="fma-date"><span>${d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase()}</span><strong>${d.getDate()}</strong></span>
      <span class="fma-main"><strong>${esc(r.players[0].name)} vs ${esc(r.players[1].name)}</strong><span>${esc(whenText(r.date, r.startTime).split(' · ')[1])} · ${esc(r.courtName || '')}</span></span>
      <span class="fma-pill fma-pill--${r.state}">${r.state === 'upcoming' ? 'Upcoming' : r.state === 'played' ? 'Played' : 'Cancelled'}</span>${ICON.chev}
    </button>`;
  }).join('');
  const from = m && m.total ? (m.page - 1) * m.perPage + 1 : 0;
  const to = m ? Math.min(m.total, m.page * m.perPage) : 0;
  const pages = m ? Math.max(1, Math.ceil(m.total / m.perPage)) : 1;
  return `<div class="fma-tools">
      <label class="fma-search">${ICON.search}<input type="search" id="fmaQ" placeholder="Search players" aria-label="Search players" value="${esc(ad.q)}"></label>
      <div class="fma-chips" role="group" aria-label="Status">${chips}</div>
    </div>
    <div class="fma-card">${rows}</div>
    ${m && m.total ? `<div class="fma-pager"><span>${from}-${to} of ${m.total}</span><span>
      <button class="fma-pg" data-page="${m.page - 1}" aria-label="Previous page"${m.page <= 1 ? ' disabled' : ''}>${ICON.back}</button>
      <button class="fma-pg" data-page="${m.page + 1}" aria-label="Next page"${m.page >= pages ? ' disabled' : ''}>${ICON.chev}</button></span></div>` : ''}`;
}

function _adminPlayerHTML(p) {
  const pr = p.prefs || {};
  const ends = new Date(p.endsAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const courts = pr.courts && pr.courts.length ? `Court${pr.courts.length > 1 ? 's' : ''} ${pr.courts.join(', ')}` : 'Any court';
  return `<div class="fma-detail fm-in">
    <button class="btn btn-secondary btn-sm" data-act="back-list">${ICON.back}Searching</button>
    <div class="fma-head">${avatarHTML({ name: p.name, photo_path: p.photo }, 'fma-avatar fma-avatar--lg')}
      <div><h2>${esc(p.name)}</h2><span>Searching for ${_waited(p.waitedHours)}</span></div></div>
    <dl class="fma-dl">
      <div><dt>Rating</dt><dd>${p.rating ?? '-'}</dd></div>
      <div><dt>Plays</dt><dd>${pr.range === 'wide' ? 'Wider range' : 'Close to their level'}</dd></div>
      <div><dt>Times</dt><dd>${esc(_timesSummary(pr))}</dd></div>
      <div><dt>Notice</dt><dd>${pr.noticeHours} hours</dd></div>
      <div><dt>Courts</dt><dd>${esc(courts)}</dd></div>
      <div><dt>Search ends</dt><dd>${esc(ends)}</dd></div>
    </dl>
    <div class="fma-actions">
      <button class="btn btn-primary" data-act="admin-profile" data-player-id="${p.playerId}">View profile</button>
      <button class="btn btn-danger-outline" data-act="admin-cancel-search" data-id="${p.searchId}">Cancel their search</button>
    </div>
  </div>`;
}

function _adminWire(root) {
  root.querySelector('.fma')?.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-open-player],[data-open-match],[data-status],[data-page],[data-act]');
    if (!t || t.disabled) return;
    if (t.dataset.tab) {
      // Switch at once if this tab has been seen; otherwise keep what is on
      // screen until its list arrives, so the page never flashes empty.
      ad.tab = t.dataset.tab;
      const cached = ad.tab === 'searching' ? ad.searching : ad.matches;
      if (cached) _adminPaint();
      return _adminLoad();
    }
    if (t.dataset.openPlayer != null) { ad.sel = ad.searching[Number(t.dataset.openPlayer)]; ad.painted = false; return _adminPaint(); }
    if (t.dataset.openMatch) return _openMatch(Number(t.dataset.openMatch));
    if (t.dataset.status) { ad.status = t.dataset.status; ad.page = 1; return _adminLoad(); }
    if (t.dataset.page) { ad.page = Number(t.dataset.page); return _adminLoad(); }
    const act = t.dataset.act;
    if (act === 'back-list') { ad.sel = null; ad.painted = false; return _adminPaint(); }
    if (act === 'admin-profile') return window.openPlayerProfile?.(Number(t.dataset.playerId));
    if (act === 'admin-cancel-search') {
      try { await window.api.famCancelSearch(Number(t.dataset.id)); toast('Search cancelled', 'success'); } catch (err) { toast(err.message, 'error'); }
      ad.sel = null; ad.searching = null; _adminPaint(); return _adminLoad();
    }
  });
  const q = root.querySelector('#fmaQ');
  if (q) {
    let timer = null;
    q.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => { ad.q = q.value; ad.page = 1; await _adminLoad(); const again = document.getElementById('fmaQ'); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } }, 250);
    });
  }
}

async function _openMatch(id) {
  let card;
  try { card = await window.api.famMatchCard(id); } catch (e) { toast(e.message || 'Could not load that match.', 'error'); return; }
  const upcoming = card.fam_status === 'booked' && card.scheduled_date >= new Date().toISOString().slice(0, 10);
  const foot = upcoming && can('schedule')
    ? '<button class="btn btn-danger-outline btn-lg btn-block" id="fmaCancelMatch">Cancel match</button>' : '';
  openMatchCardFrom(card, {
    kicker: card.fam_status === 'cancelled' ? 'Ladder match · Find a Match · Cancelled' : 'Ladder match · Find a Match',
    footHTML: foot,
    onOpen: (body) => {
      body.querySelector('#fmaCancelMatch')?.addEventListener('click', async () => {
        try { await window.api.famCancelMatch(id); toast('Match cancelled and court freed', 'success'); } catch (e) { toast(e.message, 'error'); return; }
        modal.close();
        _adminLoad();
      });
    },
  });
}
