import { state, isAdmin, can } from '../state.js';
import { esc, toast, clubTodayStr, avatarInner } from '../utils.js';
import { isNew, visitPainted } from '../unread.js';

// ===== EVENTS =====
// Club happenings members sign up for. One list, one detail column: socials,
// open days, and registration events that point at a league or tournament so
// signing up for those starts in the same place as everything else.
//
// Vocabulary is fixed: Sign up / Signed up / Withdraw. Capacity counts members
// and their guests together; the server owns the arithmetic and this page
// mirrors it by disabling what would not fit.

let ev = {};
let _instance = 0;

const _MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const _DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function _d(dateStr) {
  return new Date(dateStr + 'T12:00:00');
}
function _todayIso() {
  return clubTodayStr();
}
// "7:00 pm" from "19:00".
function _time12(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
// "7:00 pm" or "7:00 pm – 9:00 pm"; a time is always a span or nothing.
function _timeRange(e) {
  if (!e.start_time) return '';
  return e.end_time ? `${_time12(e.start_time)} – ${_time12(e.end_time)}` : _time12(e.start_time);
}
// "Fri 18 Sep · 7:00 pm – 9:00 pm" for cards.
function _when(e) {
  const d = _d(e.event_date);
  const base = `${_DAYS_SHORT[d.getDay()]} ${d.getDate()} ${_MONTHS_SHORT[d.getMonth()]}`;
  return e.start_time ? `${base} · ${_timeRange(e)}` : base;
}
// "Thu 15 Oct 2026 · 6:30 pm" for the hero.
function _whenLong(e) {
  const d = _d(e.event_date);
  const base = `${_DAYS_SHORT[d.getDay()]} ${d.getDate()} ${_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  return e.start_time ? `${base} · ${_timeRange(e)}` : base;
}
// An admin's marker only. A member who can see the event is a member, and the
// people it is kept from never see it at all, so the tag would only tell them
// what they already are.
function _membersOnlyPill(e, onHero = false) {
  return e.members_only && isAdmin() ? `<span class="chip ${onHero ? 'chip--hero' : 'chip--members'} ev-members-pill">Members only</span>` : '';
}
function _monthKey(e) {
  const d = _d(e.event_date);
  return `${_MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
}
function _isPastEvent(e) {
  return e.event_date < _todayIso();
}

// One status pill per event, in priority order.
function _pill(e) {
  if (_isPastEvent(e) && e.my_signup) return { label: 'You went', cls: 'green' };
  if (_isPastEvent(e)) return { label: 'Past', cls: 'grey' };
  if (e.my_signup) return { label: 'Signed up', cls: 'green' };
  if (e.full) return { label: 'Full', cls: 'grey' };
  return { label: 'Open', cls: 'blue' };
}

function _attendWord(e) {
  if (e.link?.type === 'league') return 'registered';
  return _isPastEvent(e) ? 'attended' : 'attending';
}

const _TINTS = ['#e2e6ee', '#d8dff0', '#cdd6ec'];
function _avatarStack(e, cls) {
  const faces = [];
  // Your own face is your photo when you have one, and the ME circle when you
  // do not; the row is already marked as yours either way.
  if (e.my_signup) faces.push({ label: 'ME', photo_path: state.currentUser?.photo_path || null, me: true });
  for (const p of e.preview || []) faces.push({ label: p.initials, photo_path: p.photo_path || null, me: false });
  return faces.slice(0, 3).map((f, i) => `<span class="ev-av ${cls}${f.me ? ' ev-av--me' : ''}"
    style="${f.me || f.photo_path ? '' : `background:${_TINTS[i % _TINTS.length]}`}">${f.photo_path ? avatarInner(f) : esc(f.label)}</span>`).join('');
}

function _typeChip(link, hero) {
  if (!link) return '';
  return `<span class="chip${hero ? ' chip--hero' : ` chip--${link.type}`}">${esc(link.type)}</span>`;
}

function _spotsLine(e) {
  if (_isPastEvent(e)) return '';
  if (e.max_people == null) return 'No limit';
  if (e.full) return `${e.max_people} of ${e.max_people}`;
  return `${e.spots_left} spots left`;
}

// ── Entry ─────────────────────────────────────────────────────────────────────
export function renderEvents() {
  _instance++;
  ev = {
    tab: 'upcoming',
    events: [],
    selectedId: null,
    detail: null,
    rosterOpen: false,
    pendingGuests: 0,
    justAdded: null,         // admin: the attendee whose row tints once
    addFocus: false,         // admin: put the cursor back after a re-render
    view: 'list',            // mobile: 'list' | 'detail'
    modal: null,             // null | {mode:'create'} | {mode:'edit', id}
    form: null,
    linkQuery: '',
    linkResults: [],
    confirmDelete: false,
    busy: false,
    status: 'loading',
  };

  document.getElementById('pageTitle').textContent = 'Events';
  const content = document.getElementById('mainContent');
  content.classList.add('content--flush');
  content.innerHTML = '<div class="ev-page"><div class="modal-loading">Loading events…</div></div>';

  _load(true);
}

async function _load(selectFirst = false) {
  const my = _instance;
  try {
    ev.events = await window.api.getEvents(ev.tab);
    ev.status = 'ready';
  } catch (e) {
    if (_instance !== my) return;
    ev.status = 'error';
    _paint();
    return;
  }
  if (_instance !== my) return;
  if (selectFirst || (ev.selectedId != null && !ev.events.some((e) => e.id === ev.selectedId))) {
    ev.selectedId = ev.events[0]?.id ?? null;
  }
  // Arriving from a link that names an event - the dashboard's schedule block -
  // opens that one, on a phone as its detail view rather than the list.
  const asked = state.currentEventId;
  if (asked != null) {
    state.currentEventId = null;
    if (ev.events.some((e) => e.id === asked)) {
      ev.selectedId = asked;
      ev.view = 'detail';
    }
  }
  if (ev.selectedId != null) await _loadDetail();
  else ev.detail = null;
  if (_instance !== my) return;
  _paint();
}

async function _loadDetail() {
  const my = _instance;
  try {
    ev.detail = ev.selectedId != null ? await window.api.getEvent(ev.selectedId) : null;
  } catch (e) {
    if (_instance === my) ev.detail = null;
  }
}

async function _select(id) {
  ev.selectedId = id;
  window.setRouteUrl?.(`/events/${id}`);
  ev.rosterOpen = false;
  ev.pendingGuests = 0;
  ev.view = 'detail';
  await _loadDetail();
  _paint();
}

// A write landed (or failed as 409): both columns re-read so counts, pills and
// the avatar stacks all agree with the server again.
async function _refresh() {
  const my = _instance;
  try { ev.events = await window.api.getEvents(ev.tab); } catch (_) {}
  await _loadDetail();
  if (_instance === my) _paint();
}

// ── Top bar ───────────────────────────────────────────────────────────────────
function _topbarHTML() {
  return `
    ${can('events') ? `
      <button class="btn btn-primary" id="evNew">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>
        New event
      </button>` : ''}`;
}

// ── List column ───────────────────────────────────────────────────────────────
function _cardHTML(e) {
  const d = _d(e.event_date);
  const p = _pill(e);
  const sel = e.id === ev.selectedId;
  // Posted since the member last opened Events: a dot before the name and the
  // list tint, for this visit only. Selected keeps its own look.
  const fresh = isNew('events', e.created_at);
  const nameHTML = `<span class="ev-card-name">${esc(e.name)}</span>`;
  return `
    <div class="ev-card${sel ? ' ev-card--sel' : ''}${fresh ? ' um-new' : ''}" data-ev="${e.id}">
      <div class="ev-date">
        <span class="ev-date-dow">${_DAYS_SHORT[d.getDay()].toUpperCase()}</span>
        <span class="ev-date-day">${d.getDate()}</span>
      </div>
      <div class="ev-card-mid">
        ${fresh ? `<span class="um-nameline"><span class="um-mark" role="img" aria-label="New"></span>${nameHTML}</span>` : nameHTML}
        <div class="ev-card-meta">${_typeChip(e.link, false)}<span class="ev-card-when">${esc(_when(e))}</span>${_membersOnlyPill(e)}</div>
        <div class="ev-card-people">
          <div class="ev-avs">${_avatarStack(e, 'ev-av--card')}</div>
          <span class="ev-card-count">${e.total} ${_attendWord(e)}</span>
        </div>
      </div>
      <div class="ev-card-right">
        <span class="pill pill--${p.cls}">${p.label}</span>
        <span class="ev-card-spots">${_spotsLine(e)}</span>
      </div>
      <svg class="ev-card-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 6l6 6-6 6"/></svg>
    </div>`;
}

function _listHTML() {
  const groups = [];
  for (const e of ev.events) {
    const key = _monthKey(e);
    let g = groups[groups.length - 1];
    if (!g || g.month !== key) { g = { month: key, events: [] }; groups.push(g); }
    g.events.push(e);
  }
  const cards = groups.map((g) => `
    <span class="ev-month">${esc(g.month)}</span>
    ${g.events.map(_cardHTML).join('')}`).join('');
  return `
    <div class="ev-list-col">
      <div class="tabbar ev-tabs">
        <button class="tab${ev.tab === 'upcoming' ? ' tab--on' : ''}" data-tab="upcoming">Upcoming</button>
        <button class="tab${ev.tab === 'past' ? ' tab--on' : ''}" data-tab="past">Past</button>
      </div>
      ${ev.events.length ? cards : `<div class="ev-empty">No ${ev.tab === 'past' ? 'past' : 'upcoming'} events${can('events') && ev.tab === 'upcoming' ? '. Create one with New event.' : '.'}</div>`}
    </div>`;
}

// ── Detail column ─────────────────────────────────────────────────────────────
function _heroHTML(e) {
  const p = _pill(e);
  return `
    <div class="ev-hero">
      <div class="ev-hero-top">
        <span class="pill pill--hero-${p.cls}">${p.label}</span>
        ${_typeChip(e.link, true)}
        <span class="ev-spacer"></span>
        ${can('events') ? `
          <button class="ev-hero-edit" id="evEdit">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 00-3-3L5 17v3zM13.5 6.5l3 3"/></svg>
            Edit
          </button>` : ''}
      </div>
      <span class="ev-hero-name">${esc(e.name)}</span>
      <span class="ev-hero-when">${esc(_whenLong(e))}</span>${_membersOnlyPill(e, true)}
      ${e.description?.trim() ? `<span class="ev-hero-desc">${esc(e.description)}</span>` : ''}
      ${e.link ? `
        <button class="ev-hero-link" id="evGoLink">
          <span>Go to ${esc(e.link.type)} · ${esc(e.link.name)}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
        </button>` : ''}
    </div>`;
}

function _factsHTML(e) {
  const pct = e.max_people == null ? 0 : Math.min(100, Math.round((e.total / e.max_people) * 100));
  const capacityLine = e.max_people == null ? 'No limit' : (e.full ? 'Full' : `${e.spots_left} spots left of ${e.max_people}`);
  const breakdown = `${e.members_count} member${e.members_count === 1 ? '' : 's'}`
    + (e.guests_count ? ` + ${e.guests_count} guest${e.guests_count === 1 ? '' : 's'}` : '');
  return `
    <div class="ev-facts">
      <div class="ev-facts-main">
        <div class="ev-facts-head">
          <span class="section-label">Attending</span>
          <span class="ev-facts-cap">${esc(capacityLine)}</span>
        </div>
        <div class="ev-facts-nrow">
          <span class="ev-facts-n">${e.total}</span>
          <span class="ev-facts-breakdown">${esc(breakdown)}</span>
        </div>
        ${e.max_people != null && !_isPastEvent(e) ? `
          <div class="ev-bar"><span class="ev-bar-fill${e.full ? ' ev-bar-fill--full' : ''}" style="width:${pct}%"></span></div>` : ''}
      </div>
      <div class="ev-facts-rows">
        ${e.guests_allowed === 0 && !isAdmin() ? '' : `<div class="ev-facts-row"><span>Guests</span><b>${e.guests_allowed === 0 ? 'Not allowed' : `Up to ${e.guests_allowed} per member`}</b></div>`}
        <div class="ev-facts-row"><span>Capacity</span><b>${e.max_people == null ? 'No limit' : `${e.max_people} people`}</b></div>
      </div>
    </div>`;
}

function _actionHTML(e) {
  // Admins manage; only members sign up. Past events take no action at all.
  if (isAdmin() || _isPastEvent(e) || state.currentUser?.playerId == null) return '';
  const signedUp = !!e.my_signup;
  const myGuests = e.my_signup?.guests ?? 0;
  const shown = signedUp ? myGuests : ev.pendingGuests;
  const canJoin = !signedUp && !e.full && (e.spots_left == null || e.spots_left >= 1 + ev.pendingGuests);
  const canInc = shown < e.guests_allowed
    && (e.spots_left == null || (signedUp ? e.spots_left >= 1 : e.spots_left >= 2 + ev.pendingGuests));
  const showStepper = e.guests_allowed > 0 && (signedUp || !e.full);
  const btnLabel = e.full ? 'Event is full' : (ev.pendingGuests ? `Sign up · you + ${ev.pendingGuests}` : 'Sign up');
  return `
    <div class="ev-action${signedUp ? ' ev-action--in' : ''}">
      ${showStepper ? `
        <div class="ev-guestrow">
          <div class="ev-guestrow-text">
            <span class="ev-guestrow-q">Bringing guests?</span>
            <span class="ev-guestrow-hint">Up to ${e.guests_allowed} · counts toward capacity</span>
          </div>
          <div class="ev-stepper">
            <button class="ev-step" id="evGuestDown"${shown > 0 ? '' : ' disabled'}>−</button>
            <span class="ev-step-n">${shown}</span>
            <button class="ev-step" id="evGuestUp"${canInc ? '' : ' disabled'}>+</button>
          </div>
        </div>` : ''}
      ${signedUp ? `
        <div class="ev-signed">
          <span class="ev-signed-check"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3"><path d="M5 12l5 5L20 7"/></svg></span>
          <div class="ev-signed-text">
            <span class="ev-signed-title">You're signed up</span>
            <span class="ev-signed-sub">${myGuests ? `You + ${myGuests} guest${myGuests === 1 ? '' : 's'}` : 'Just you'}</span>
          </div>
          <button class="ev-withdraw" id="evWithdraw">Withdraw</button>
        </div>` : `
        <button class="btn btn-primary btn-lg btn-block" id="evSignUp"${canJoin ? '' : ' disabled'}>${btnLabel}</button>`}
    </div>`;
}

// The admin's way onto the list: one field, up to six matches, click to add.
// The same control the upcoming-league roster ships, in its own strip - the
// footer below it already carries ADMIN, Print and Export CSV.
//
// A full event blocks it. The strip stays rather than disappearing: an admin
// who knows the control lives here should be told why it is unavailable, and a
// vanished input reads as a bug. Removing someone brings it back.
function _addHTML(e) {
  if (e.full) {
    return `
      <div class="ev-roster-add ev-roster-add--full">
        <span class="ev-roster-add-blocked">
          <span>Event is full</span><i>${e.total} of ${e.max_people}</i>
        </span>
      </div>`;
  }
  return `
    <div class="ev-roster-add">
      <input id="evAdd" placeholder="Add a member by name or number" autocomplete="off"
        role="combobox" aria-expanded="false" aria-controls="evAddDrop" aria-autocomplete="list">
      <div class="ev-roster-add-drop" id="evAddDrop" role="listbox" hidden></div>
    </div>`;
}

function _rosterHTML(e) {
  const admin = can('events');
  const myId = state.currentUser?.playerId;
  const rows = [];
  const mine = (e.attendees || []).find((a) => a.player_id === myId);
  if (mine) rows.push({ ...mine, isMe: true });
  for (const a of e.attendees || []) if (a.player_id !== myId) rows.push({ ...a, isMe: false });

  const LIMIT = 6;
  const shown = ev.rosterOpen ? rows : rows.slice(0, LIMIT);
  const gLabel = (n) => (n === 0 ? '—' : `${n} guest${n === 1 ? '' : 's'}`);
  const rowsHTML = shown.map((a) => `
    <div class="ev-row${a.isMe ? ' ev-row--me' : ''}${admin ? ' ev-row--admin' : ''}${a.player_id === ev.justAdded ? ' ev-row--new' : ''}">
      <span class="ev-av ev-av--row${a.isMe ? ' ev-av--me' : ''}">${a.photo_path ? avatarInner(a) : esc(a.isMe ? 'ME' : a.initials)}</span>
      <span class="ev-row-name">${esc(a.isMe ? 'You' : a.name)}</span>
      ${admin ? `<span class="ev-row-no">${esc(a.member_number || '')}</span>` : ''}
      <span class="ev-row-guests${a.guests ? '' : ' ev-row-guests--none'}${a.isMe ? ' ev-row-guests--me' : ''}">${gLabel(a.guests)}</span>
      ${admin ? `<button class="ev-row-x" data-remove="${a.player_id}" title="Remove from event">×</button>` : ''}
    </div>`).join('');

  const countText = `${e.members_count} member${e.members_count === 1 ? '' : 's'}`
    + (e.guests_count ? ` · ${e.guests_count} guest${e.guests_count === 1 ? '' : 's'}` : '');

  return `
    <div class="ev-roster">
      <div class="ev-roster-head">
        <span class="section-label">Who's going</span>
        <span class="ev-roster-count">${esc(countText)}</span>
      </div>
      ${admin && rows.length ? `
        <div class="ev-roster-cols">
          <span></span><span>MEMBER</span><span>NO.</span><span class="ev-roster-cols-g">GUESTS</span><span></span>
        </div>` : ''}
      ${rowsHTML || `<div class="ev-roster-none">No one yet.${admin ? '<span>Members sign up from this page. You can add people below.</span>' : ''}</div>`}
      ${rows.length > LIMIT ? `
        <button class="ev-roster-more" id="evRosterToggle">${ev.rosterOpen ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}
      ${admin ? _addHTML(e) : ''}
      ${admin ? `
        <div class="ev-roster-foot">
          <span class="chip chip--league">ADMIN</span>
          <span class="ev-spacer"></span>
          <button class="btn btn-secondary btn-sm" id="evPrintBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V3h12v6M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v7H6z"/></svg>
            Print
          </button>
          <button class="btn btn-primary btn-sm" id="evExportBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 3v12M7 10l5 5 5-5M4 19h16"/></svg>
            Export CSV
          </button>
        </div>` : ''}
    </div>`;
}

function _detailHTML() {
  const e = ev.detail;
  if (!e) return `<div class="ev-detail-col"><div class="ev-empty">Select an event.</div></div>`;
  return `
    <div class="ev-detail-col">
      <button class="ev-back" id="evBack">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M15 6l-6 6 6 6"/></svg>
        Events
      </button>
      ${_heroHTML(e)}
      ${_factsHTML(e)}
      ${_actionHTML(e)}
      ${_rosterHTML(e)}
    </div>`;
}

// ── Modal ─────────────────────────────────────────────────────────────────────
function _modalHTML() {
  if (!ev.modal) return '';
  const f = ev.form;
  const editing = ev.modal.mode === 'edit';
  const valid = f.name.trim() && f.date;
  const linked = f.linked;
  return `
    <div class="ev-overlay" id="evOverlay">
      <div class="ev-modal" id="evModal">
        <div class="ev-modal-head">
          <span class="ev-modal-title">${editing ? 'Edit event' : 'New event'}</span>
          <button class="ev-modal-x" id="evModalClose">×</button>
        </div>
        <div class="ev-modal-body">
          <label class="ev-field">
            <span>Name</span>
            <input class="ev-input" id="evfName" type="text" placeholder="e.g. Back to the Bunker" value="${esc(f.name)}">
          </label>
          <label class="ev-field">
            <span>Description</span>
            <textarea class="ev-input ev-input--area" id="evfDesc" rows="3" placeholder="What is it, where to meet, what to bring…">${esc(f.description)}</textarea>
          </label>
          <div class="ev-field-cols">
            <label class="ev-field">
              <span>Date</span>
              <input class="ev-input" id="evfDate" type="date" value="${esc(f.date)}">
            </label>
            <label class="ev-field">
              <span>Time <i class="ev-optional">(optional)</i></span>
              <div class="ev-time-range">
                <input class="ev-input" id="evfTime" type="time" value="${esc(f.time)}" aria-label="Start time">
                <span class="ev-time-dash">–</span>
                <input class="ev-input" id="evfEndTime" type="time" value="${esc(f.endTime)}" aria-label="End time">
              </div>
              <em id="evfTimeHint">${esc(_timeHint(f))}</em>
            </label>
          </div>
          <label class="ev-field ev-field--check">
            <input type="checkbox" id="evfMembersOnly"${f.membersOnly ? ' checked' : ''}>
            <span>Members only<em>Only club members see this event and can sign up.</em></span>
          </label>
          <div class="ev-field-cols">
            <label class="ev-field">
              <span>Guests allowed</span>
              <input class="ev-input${linked ? ' ev-input--off' : ''}" id="evfGuests" type="number" min="0" value="${esc(String(f.guests))}"${linked ? ' disabled' : ''}>
              <em>${linked ? 'No guests for a league or tournament.' : 'Per member. 0 = no guests.'}</em>
            </label>
            <label class="ev-field">
              <span>Max people</span>
              <input class="ev-input" id="evfMax" type="number" min="1" placeholder="No limit" value="${esc(f.max)}">
              <em>Members + guests. Blank = no limit.</em>
            </label>
          </div>
          <div class="ev-field">
            <span>Link to a league or tournament <i class="ev-optional">(optional)</i></span>
            ${linked ? `
              <div class="ev-linked">
                <span class="chip chip--${linked.type}">${esc(linked.type)}</span>
                <span class="ev-linked-name">${esc(linked.name)}</span>
                <button class="ev-linked-x" id="evLinkClear">×</button>
              </div>` : `
              <div class="ev-search">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
                <input class="ev-input ev-input--search" id="evfLink" type="text" placeholder="Search leagues and tournaments…" value="${esc(ev.linkQuery)}" autocomplete="off">
                ${ev.linkQuery.trim() ? `
                  <div class="ev-search-drop" id="evLinkDrop">
                    ${ev.linkResults.length ? ev.linkResults.map((l, i) => `
                      <button class="ev-search-row" data-link="${i}">
                        <span class="chip chip--${l.type}">${esc(l.type)}</span>
                        <span class="ev-search-name">${esc(l.name)}</span>
                        <span class="ev-search-meta">${esc(l.meta || '')}</span>
                      </button>`).join('') : '<span class="ev-search-none">No matches</span>'}
                  </div>` : ''}
              </div>`}
            <em>Players sign up here; the event detail gets a "Go to league / tournament" button.</em>
          </div>
        </div>
        <div class="ev-modal-foot">
          ${editing ? `<button class="btn ${ev.confirmDelete ? 'btn-danger' : 'btn-danger-outline'}" id="evDelete">${ev.confirmDelete ? 'Confirm delete' : 'Delete event'}</button>` : ''}
          <span class="ev-spacer"></span>
          <button class="btn btn-secondary" id="evCancel">Cancel</button>
          <button class="btn btn-primary" id="evSave"${valid && !ev.busy ? '' : ' disabled'}>${editing ? 'Save changes' : 'Create event'}</button>
        </div>
      </div>
    </div>`;
}

// ── Paint & wire ──────────────────────────────────────────────────────────────
function _paint() {
  const content = document.getElementById('mainContent');
  if (!content) return;

  document.getElementById('topbarActions').innerHTML = _topbarHTML();

  if (ev.status === 'error') {
    content.innerHTML = '<div class="ev-page"><div class="ev-empty">Couldn\'t load events. Please try again.</div></div>';
    return;
  }

  const listEl = content.querySelector('.ev-list-col');
  const listScroll = listEl ? listEl.scrollTop : 0;

  content.innerHTML = `
    <div class="ev-page${ev.view === 'detail' ? ' ev-page--detail' : ''}">
      <div class="ev-cols">
        ${_listHTML()}
        <div class="ev-detail-well">${_detailHTML()}</div>
      </div>
      ${_modalHTML()}
    </div>`;

  const newList = content.querySelector('.ev-list-col');
  if (newList) newList.scrollTop = listScroll;

  _wire(content);
  visitPainted('events');
}

function _wire(content) {
  document.getElementById('evNew')?.addEventListener('click', () => _openModal('create'));

  content.querySelectorAll('.ev-tabs .tab').forEach((b) => b.addEventListener('click', () => {
    if (ev.tab === b.dataset.tab) return;
    ev.tab = b.dataset.tab;
    ev.rosterOpen = false;
    ev.pendingGuests = 0;
    _load(true);
  }));

  content.querySelectorAll('[data-ev]').forEach((c) => c.addEventListener('click', () => _select(Number(c.dataset.ev))));
  document.getElementById('evBack')?.addEventListener('click', () => { ev.view = 'list'; window.setRouteUrl?.('/events'); _paint(); });

  document.getElementById('evEdit')?.addEventListener('click', () => _openModal('edit'));
  document.getElementById('evGoLink')?.addEventListener('click', () => {
    const link = ev.detail?.link;
    if (!link) return;
    if (link.type === 'league') window.navigate('leagueDetail', { league: { id: link.id, name: link.name } });
    else window.navigate('tournamentDetail', { tournamentId: link.id });
  });

  // ---- sign up / guests / withdraw ----
  const e = ev.detail;
  document.getElementById('evSignUp')?.addEventListener('click', async () => {
    if (ev.busy) return;
    ev.busy = true;
    try {
      await window.api.signUpForEvent(e.id, { guests: ev.pendingGuests });
      ev.pendingGuests = 0;
    } catch (err) {
      toast(err.message || 'Could not sign up.', 'error');
    }
    ev.busy = false;
    _refresh();
  });
  document.getElementById('evWithdraw')?.addEventListener('click', async () => {
    if (ev.busy) return;
    ev.busy = true;
    try { await window.api.withdrawFromEvent(e.id); } catch (err) { toast(err.message, 'error'); }
    ev.busy = false;
    _refresh();
  });
  const stepGuests = async (delta) => {
    if (ev.busy) return;
    if (e.my_signup) {
      ev.busy = true;
      try { await window.api.updateEventSignup(e.id, { guests: (e.my_signup.guests || 0) + delta }); } catch (err) { toast(err.message, 'error'); }
      ev.busy = false;
      _refresh();
    } else {
      ev.pendingGuests = Math.max(0, ev.pendingGuests + delta);
      _paint();
    }
  };
  document.getElementById('evGuestUp')?.addEventListener('click', () => stepGuests(1));
  document.getElementById('evGuestDown')?.addEventListener('click', () => stepGuests(-1));

  // ---- roster ----
  document.getElementById('evRosterToggle')?.addEventListener('click', () => {
    ev.rosterOpen = !ev.rosterOpen;
    _paint();
  });
  content.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async (evt) => {
    evt.stopPropagation();
    try { await window.api.removeEventAttendee(e.id, Number(b.dataset.remove)); } catch (err) { toast(err.message, 'error'); }
    _refresh();
  }));
  _wireAdd(e);
  document.getElementById('evExportBtn')?.addEventListener('click', () => {
    window.open(`/api/events/${e.id}/export.csv`);
  });
  document.getElementById('evPrintBtn')?.addEventListener('click', () => _print(e));

  _wireModal(content);
}

// A print-friendly attendee list: a dedicated node on <body>, shown only by
// the @media print rules, removed as soon as the dialog closes.
function _print(e) {
  document.getElementById('evPrint')?.remove();
  const rows = (e.attendees || []).map((a) => `
    <tr><td>${esc(a.name)}</td><td>${esc(a.member_number || '')}</td><td>${a.guests || 0}</td></tr>`).join('');
  const el = document.createElement('div');
  el.id = 'evPrint';
  el.innerHTML = `
    <h1>${esc(e.name)}</h1>
    <p>${esc(_whenLong(e))} · ${e.total} attending (${e.members_count} members, ${e.guests_count} guests)</p>
    <table><thead><tr><th>Member</th><th>No.</th><th>Guests</th></tr></thead><tbody>${rows}</tbody></table>`;
  document.body.appendChild(el);
  document.body.classList.add('ev-printing');
  const cleanup = () => {
    document.body.classList.remove('ev-printing');
    el.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
}

// ---- modal ----
function _openModal(mode) {
  const e = ev.detail;
  ev.confirmDelete = false;
  ev.linkQuery = '';
  ev.linkResults = [];
  if (mode === 'edit' && e) {
    ev.modal = { mode: 'edit', id: e.id };
    ev.form = {
      name: e.name, description: e.description || '', date: e.event_date,
      time: e.start_time || '', endTime: e.end_time || '', membersOnly: !!e.members_only,
      guests: e.guests_allowed, max: e.max_people == null ? '' : String(e.max_people),
      linked: e.link ? { ...e.link } : null,
    };
  } else {
    ev.modal = { mode: 'create' };
    ev.form = { name: '', description: '', date: '', time: '', endTime: '', membersOnly: false, guests: 0, max: '', linked: null };
  }
  _paint();
  document.getElementById('evfName')?.focus();
}

function _closeModal() {
  ev.modal = null;
  ev.form = null;
  ev.confirmDelete = false;
  _paint();
}

// Why the form cannot be saved yet, as far as the time goes; empty when it can.
function _timeHint(f) {
  if (!!f.time !== !!f.endTime) return 'Enter both a start and an end time, or neither.';
  if (f.time && f.endTime <= f.time) return 'The end time must be after the start.';
  return '';
}
function _formValid(f) {
  return !!(f.name.trim() && f.date) && !_timeHint(f);
}

// Typing filters the club list; a click adds straight away. No confirm step -
// one wrong pick is undone by the x beside the row it makes.
function _wireAdd(e) {
  const input = document.getElementById('evAdd');
  const drop = document.getElementById('evAddDrop');
  if (!input || !drop) return;

  // The roster is the last block in a scrolling column, so there is rarely room
  // below it; the list opens upward, which on a phone also keeps it clear of
  // the keyboard.
  const already = new Set((e.attendees || []).map((a) => a.player_id));
  let hits = [];
  let active = 0;

  const close = () => {
    drop.hidden = true;
    drop.innerHTML = '';
    hits = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const paint = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) return close();
    // A members-only event takes members only, so nobody else is offered -
    // no greyed row, no note about the gap. This list is admin-only, which is
    // the only reason it may read is_member at all.
    const pool = (state.players || []).filter((p) => !already.has(p.id) && (!e.members_only || p.is_member));
    hits = pool.filter((p) => p.name.toLowerCase().includes(q)
      || String(p.member_number || '').toLowerCase().includes(q)).slice(0, 6);
    active = 0;
    if (!hits.length) {
      // If the query matches somebody who is already going, say so: otherwise
      // "No one matches" reads as though they are not in the club.
      const on = (e.attendees || []).find((a) => a.name.toLowerCase().includes(q));
      drop.innerHTML = `<span class="ev-roster-add-none">No one matches.${on ? ` ${esc(on.name)} is already on the list.` : ''}</span>`;
    } else {
      drop.innerHTML = hits.map((p, i) => `
        <button class="ev-roster-add-hit${i === 0 ? ' is-active' : ''}" role="option" id="evAddOpt${p.id}"
          aria-selected="${i === 0}" data-add="${p.id}">${esc(p.name)}${p.member_number ? `<i>#${esc(p.member_number)}</i>` : ''}</button>`).join('');
      input.setAttribute('aria-activedescendant', `evAddOpt${hits[0].id}`);
      // mousedown, not click: blur would close the list before a click landed.
      drop.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('mousedown', (evt) => {
        evt.preventDefault();
        add(Number(b.dataset.add));
      }));
    }
    drop.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  const move = (step) => {
    if (!hits.length) return;
    active = (active + step + hits.length) % hits.length;
    drop.querySelectorAll('.ev-roster-add-hit').forEach((b, i) => {
      b.classList.toggle('is-active', i === active);
      b.setAttribute('aria-selected', String(i === active));
    });
    input.setAttribute('aria-activedescendant', `evAddOpt${hits[active].id}`);
  };

  const add = async (playerId) => {
    const who = (state.players || []).find((p) => p.id === playerId);
    const query = input.value;
    close();
    input.value = '';
    try {
      const r = await window.api.addEventSignup(e.id, playerId);
      ev.justAdded = playerId;
      ev.addFocus = true;
      await _refresh();
      if (r.max_people != null && r.total >= r.max_people) toast('That fills the event', 'success');
    } catch (err) {
      // Re-read before saying anything: the usual reason an add fails is that
      // the last spot went while this list was open, and the roster has to show
      // who took it.
      await _refresh();
      if (ev.detail?.full) {
        toast('This event just filled up.', 'error');
      } else {
        toast(`Could not add ${who ? who.name : 'them'}.`, 'error');
        const back = document.getElementById('evAdd');
        if (back) { back.value = query; back.focus(); }
      }
    }
  };

  input.addEventListener('input', paint);
  input.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape') return close();
    if (evt.key === 'ArrowDown') {
      evt.preventDefault();
      return move(1);
    }
    if (evt.key === 'ArrowUp') {
      evt.preventDefault();
      return move(-1);
    }
    if (evt.key === 'Enter' && hits.length) {
      evt.preventDefault();
      add(hits[active].id);
    }
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
  // The shell loads the club list at boot, so this is only for a page that was
  // reached some other way. It cannot be allowed to fail loudly: everything
  // wired after this call - the modal among it - would go down with it.
  if (!state.players?.length) {
    Promise.resolve(window.api.getPlayers?.())
      .then((list) => { if (list) state.players = list; })
      .catch(() => {});
  }

  // A re-render replaced the field the admin was typing in, so put them back in
  // it - they usually have someone else to add.
  if (ev.addFocus) { ev.addFocus = false; input.focus(); }
  // The new row's tint runs once as an animation; the flag only has to outlive
  // this paint, and clearing it without re-rendering keeps the roster still.
  if (ev.justAdded != null) setTimeout(() => { ev.justAdded = null; }, 1400);
}

function _wireModal(content) {
  if (!ev.modal) return;
  const f = ev.form;

  document.getElementById('evOverlay')?.addEventListener('click', (evt) => {
    if (evt.target.id === 'evOverlay') _closeModal();
  });
  document.getElementById('evModalClose')?.addEventListener('click', _closeModal);
  document.getElementById('evCancel')?.addEventListener('click', _closeModal);

  // Text inputs update state without repainting, so the caret stays put; the
  // save button's enabled state is the one thing that follows along.
  const bind = (id, key) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => {
      f[key] = el.value;
      const save = document.getElementById('evSave');
      if (save) save.disabled = !_formValid(f) || ev.busy;
      const hint = document.getElementById('evfTimeHint');
      if (hint) hint.textContent = _timeHint(f);
    });
  };
  bind('evfName', 'name');
  bind('evfDesc', 'description');
  bind('evfDate', 'date');
  bind('evfTime', 'time');
  bind('evfEndTime', 'endTime');
  document.getElementById('evfMembersOnly')?.addEventListener('change', (evt) => { f.membersOnly = evt.target.checked; });
  bind('evfGuests', 'guests');
  bind('evfMax', 'max');

  const linkInput = document.getElementById('evfLink');
  let searchSeq = 0;
  linkInput?.addEventListener('input', async () => {
    ev.linkQuery = linkInput.value;
    const my = ++searchSeq;
    if (!ev.linkQuery.trim()) { ev.linkResults = []; _paintModalOnly(); return; }
    try {
      const results = await window.api.searchLinkables(ev.linkQuery);
      if (my !== searchSeq) return;
      ev.linkResults = results;
    } catch (_) { ev.linkResults = []; }
    _paintModalOnly();
  });
  content.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => {
    const l = ev.linkResults[Number(b.dataset.link)];
    if (!l) return;
    f.linked = { type: l.type, id: l.id, name: l.name };
    f.guests = 0;
    ev.linkQuery = '';
    ev.linkResults = [];
    _paintModalOnly();
  }));
  document.getElementById('evLinkClear')?.addEventListener('click', () => {
    f.linked = null;
    _paintModalOnly();
  });

  document.getElementById('evDelete')?.addEventListener('click', async () => {
    if (!ev.confirmDelete) { ev.confirmDelete = true; _paintModalOnly(); return; }
    try { await window.api.deleteEvent(ev.modal.id); } catch (err) { toast(err.message, 'error'); return; }
    ev.modal = null;
    ev.form = null;
    _load(true);
  });

  document.getElementById('evSave')?.addEventListener('click', async () => {
    if (ev.busy || !_formValid(f)) return;
    ev.busy = true;
    const body = {
      name: f.name.trim(),
      description: f.description,
      event_date: f.date,
      start_time: f.time || null,
      end_time: f.endTime || null,
      members_only: !!f.membersOnly,
      guests_allowed: f.linked ? 0 : Math.max(0, parseInt(f.guests, 10) || 0),
      max_people: f.max === '' ? null : Math.max(1, parseInt(f.max, 10) || 1),
      league_id: f.linked?.type === 'league' ? f.linked.id : null,
      tournament_id: f.linked?.type === 'tournament' ? f.linked.id : null,
    };
    try {
      let saved;
      if (ev.modal.mode === 'edit') saved = await window.api.updateEvent(ev.modal.id, body);
      else saved = await window.api.createEvent(body);
      ev.busy = false;
      ev.modal = null;
      ev.form = null;
      // The list follows the event: the tab switches to whichever side of
      // today the date landed on, and the saved event is selected.
      ev.tab = body.event_date < _todayIso() ? 'past' : 'upcoming';
      ev.selectedId = saved?.id ?? ev.selectedId;
      if (ev.selectedId != null) window.setRouteUrl?.(`/events/${ev.selectedId}`);
      ev.view = 'detail';
      await _load(false);
    } catch (err) {
      ev.busy = false;
      toast(err.message, 'error');
    }
  });
}

// The modal repaints alone on its internal changes, leaving the page (and any
// half-typed inputs elsewhere) untouched.
function _paintModalOnly() {
  const page = document.querySelector('.ev-page');
  if (!page) return;
  document.getElementById('evOverlay')?.remove();
  page.insertAdjacentHTML('beforeend', _modalHTML());
  _wireModal(page);
  if (ev.linkQuery) {
    const el = document.getElementById('evfLink');
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }
}
