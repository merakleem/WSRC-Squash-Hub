import './api.js';
import { state, isAdmin, isMember, isStaff, can, _setConflictCursor } from './state.js';
import { modal, toast, avatarHTML, playerInitials } from './utils.js';
import { openMatchCard } from './matchCard.js';
import { renderPlayerProfile, openPlayerProfile } from './pages/playerProfile.js';
import { openPickupGameModal } from './pages/ladderMatch.js';
import { openReportScoreModal } from './pages/reportScoreModal.js';
import { beginVisit, paintNav } from './unread.js';
import { pathFor, parse, PARENT } from './router.js';

// ===== PAGES, LOADED ON FIRST VISIT =====
// Each page's code is fetched the first time it is opened, not all at sign-in.
// The browser keeps a module once it has it, so a second visit is instant.
const PAGES = {
  dashboard: () => import('./pages/dashboard.js'),
  schedule: () => import('./schedule.js'),
  reportScore: () => import('./pages/reportScore.js'),
  players: () => import('./pages/players.js'),
  ladder: () => import('./pages/ladder.js'),
  leagues: () => import('./pages/leagues.js'),
  leagueDetail: () => import('./pages/leagueDetail.js'),
  createLeague: () => import('./pages/createLeague.js'),
  tournaments: () => import('./pages/tournaments.js'),
  createTournament: () => import('./pages/createTournament.js'),
  events: () => import('./pages/events.js'),
  courtBooking: () => import('./pages/courtBooking.js'),
  settings: () => import('./pages/settings.js'),
  findMatch: () => import('./pages/findMatch.js'),
  staff: () => import('./pages/staffSettings.js'),
};
// The league page keeps an edit mode that must end when you leave it. Only
// once its code has loaded is there anything to end.
let _leagueDetailMod = null;

// ===== NAVIGATION =====
// `pushHistory` adds a browser history entry for the new address; without it
// the current entry is replaced (a tab switch inside a page, or arriving from
// the address bar or the back button).
function navigate(page, params = {}, { pushHistory = true } = {}) {
  if (page !== 'leagueDetail') _leagueDetailMod?.resetLeagueEditMode();
  state.page = page;
  if (params.league) state.currentLeague = params.league;
  if (params.player) state.currentPlayer = params.player;
  if (params.tournamentId != null) state.currentTournamentId = params.tournamentId;
  // Which match the Report Score page should open on arrival, which event the
  // Events page should select, and which slot the booking page should offer.
  // Each is consumed and cleared by the page that receives it.
  state.reportMatchId = params.matchId ?? null;
  state.currentEventId = params.eventId ?? null;
  state.bookingPrefill = params.booking ?? null;
  // Which Settings tab, and which staff member's page (none: the invite page).
  if (page === 'clubSettings') state.settingsTab = params.settingsTab ?? null;
  if (page === 'staffMember') state.currentStaffId = params.staffId ?? null;

  // Sidebar active state
  const isOwnProfile = page === 'playerProfile' && state.currentPlayer?.id === state.currentUser?.playerId;
  const navPage = (page === 'leagueDetail' || page === 'createLeague') ? 'leagues'
    : (page === 'tournamentDetail' || page === 'createTournament') ? 'tournaments'
    : page === 'eventDetail' ? 'events'
    : page === 'staffMember' ? 'clubSettings'
    : isOwnProfile ? 'myProfile'
    : page === 'playerProfile' ? 'players'
    : page === 'myProfile' ? 'myProfile'
    : page;
  document.querySelectorAll('.nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.page === navPage);
  });

  // Opening the Leagues, Events or Tournaments list is what clears its unread marker, and
  // any navigation ends the visit that marks the cards.
  beginVisit(page);

  // Back button
  const btnBack = document.getElementById('btnBack');
  const showBack = !isOwnProfile && (page === 'leagueDetail' || page === 'createLeague' || page === 'playerProfile' || page === 'tournamentDetail' || page === 'createTournament' || page === 'staffMember');
  btnBack.style.display = showBack ? 'inline-flex' : 'none';

  // The address bar follows the page. Depth counts the app's own entries, so
  // Back knows whether there is an app page behind this one to return to.
  const url = pathFor(page, state);
  const here = location.pathname + location.search;
  const depth = history.state?.depth ?? 0;
  if (pushHistory && url !== here) history.pushState({ app: true, depth: depth + 1 }, '', url);
  else history.replaceState({ app: true, depth }, '', url);

  renderPage();
}

/** Keep the address in step with a selection made inside a page (no new history entry). */
function setRouteUrl(url) {
  if (url && url !== location.pathname + location.search) history.replaceState({ ...(history.state || {}), app: true }, '', url);
}

/**
 * Open whatever page the address bar names: on arrival, and when the browser
 * goes back or forward. A record named by id is fetched first.
 */
async function routeFromUrl() {
  const { page, params, load } = parse(location.pathname, location.search);
  try {
    if (load === 'player') { await openPlayerProfile(params.playerId, { pushHistory: false }); return; }
    if (load === 'league') { navigate('leagueDetail', { league: { id: params.leagueId } }, { pushHistory: false }); return; }
  } catch (_) {
    navigate(page === 'playerProfile' ? 'players' : 'leagues', {}, { pushHistory: false });
    return;
  }
  navigate(page, params, { pushHistory: false });
}

// In-app Back: the previous app page when there is one, else the list this
// page belongs to (a link opened straight onto a player has nothing behind it).
document.getElementById('btnBack').addEventListener('click', () => {
  if ((history.state?.depth ?? 0) > 0) history.back();
  else navigate(PARENT[state.page] || 'dashboard');
});

// The browser's back and forward buttons, and the swipe on a phone.
window.addEventListener('popstate', () => { routeFromUrl(); });

document.querySelectorAll('.nav-item').forEach((el) => {
  el.addEventListener('click', () => navigate(el.dataset.page));
});

// A page someone may not use (a followed link, a restored tab) renders Not
// allowed in place, under its own title.
const PAGE_TITLES = { schedule: 'Court Schedule', createLeague: 'New League', createTournament: 'New Tournament' };
function _allowed(perm, sentence) {
  if (can(perm)) return true;
  document.getElementById('pageTitle').textContent = PAGE_TITLES[state.page] || '';
  PAGES.staff().then((m) => m.renderDenied(sentence));
  return false;
}

// ===== TOP BAR EDGE =====
// The top bar draws its bottom border only while the page under it is
// scrolled. Most pages scroll .content itself, but a flush page scrolls its own
// panels, so any vertical scroller inside the page counts: scroll events do
// not bubble, hence the capture phase. A scroller that only moves sideways is
// ignored, or swiping a table would wipe the edge.
const _topbar = document.querySelector('.topbar');
const _mainContent = document.getElementById('mainContent');
function _syncTopbarEdge(scroller) {
  _topbar.classList.toggle('is-scrolled', !!scroller && scroller.scrollTop > 0);
}
document.querySelector('.main-wrapper').addEventListener('scroll', (e) => {
  const el = e.target;
  if (!(el instanceof Element) || !_mainContent.contains(el)) return;
  if (el.scrollHeight <= el.clientHeight) return;
  _syncTopbarEdge(el);
}, true);

// A new page fades in. The class stays on just long enough for the page's
// first render (some pages fill in after a fetch), then comes off so later
// re-renders - a filter, a sort - don't flicker.
let _enterTimer = null;
function _markPageEnter(contentEl) {
  contentEl.classList.remove('is-entering');
  void contentEl.offsetWidth; // restart the animation on the same element
  contentEl.classList.add('is-entering');
  clearTimeout(_enterTimer);
  _enterTimer = setTimeout(() => contentEl.classList.remove('is-entering'), 600);
}

function renderPage() {
  _syncTopbarEdge(null);
  const contentEl = document.querySelector('.content');
  _markPageEnter(contentEl);
  document.body.classList.toggle('page-fm', state.page === 'findMatch' && !isAdmin());
  contentEl.classList.remove('content--flush', 'content--dashboard', 'content--member-dash', 'content--schedule', 'content--court-booking', 'ca-page');
  _setConflictCursor(false); // clear any stuck drag cursor from the schedule page
  // Only the newest navigation draws: a page whose code arrives after the
  // member has already moved on is dropped.
  const token = ++_renderToken;
  const run = (key, fn, before) => PAGES[key]().then((m) => {
    if (token !== _renderToken) return;
    if (key === 'leagueDetail') _leagueDetailMod = m;
    if (before) m[before]();
    m[fn]();
  }).catch((err) => {
    if (token !== _renderToken) return;
    toast('This page could not be loaded. Check your connection and try again.', 'error');
    console.error(err);
  });
  switch (state.page) {
    case 'dashboard':        run('dashboard', 'renderDashboard'); break;
    case 'players':          run('players', 'renderPlayers'); break;
    case 'ladder':           run('ladder', 'renderLadder', 'resetLadderSeason'); break;
    case 'findMatch':        if (isAdmin() ? !can('schedule') : !isMember()) { navigate('dashboard'); return; } run('findMatch', 'renderFindMatch'); break;
    case 'activity':         run('dashboard', 'renderClubActivity'); break;
    case 'schedule':         if (!_allowed('schedule', 'The court schedule is managed by staff with the Court schedule and bookings permission.')) return; run('schedule', 'renderSchedule'); break;
    case 'clubSettings':     run('dashboard', 'renderClubSettings'); break;
    case 'leagues':          run('leagues', 'renderLeagues'); break;
    case 'leagueDetail':     run('leagueDetail', 'renderLeagueDetail'); break;
    case 'createLeague':     if (!_allowed('leagues', 'Creating a league needs the Leagues permission.')) return; run('createLeague', 'renderCreateLeague'); break;
    case 'playerProfile':    renderPlayerProfile(); break;
    case 'reportScore':      run('reportScore', 'renderReportScore'); break;
    case 'events':           run('events', 'renderEvents'); break;
    case 'eventDetail':      run('events', 'renderEvents'); break;
    case 'tournaments':      run('tournaments', 'renderTournaments'); break;
    case 'tournamentDetail': run('tournaments', 'renderTournamentDetail'); break;
    case 'createTournament': if (!_allowed('tournaments', 'Creating a tournament needs the Tournaments permission.')) return; run('createTournament', 'renderCreateTournament'); break;
    case 'staffMember':      run('staff', 'renderStaffMember'); break;
    // Members only, and admins are not players: the tab is hidden for them, so
    // a stale restored page must not be a way back onto it either.
    case 'courtBooking':     if (isAdmin() || !isMember()) { navigate('dashboard'); return; } run('courtBooking', 'renderCourtBooking'); break;
    // A member's own settings; an admin account is not a player and has none.
    case 'settings':         if (isAdmin()) { navigate('dashboard'); return; } run('settings', 'renderSettings'); break;
  }
}
let _renderToken = 0;

// ===== HAMBURGER MENU =====
// Module-scoped so the account popover and the drawer's profile header can
// close the drawer after they navigate.
function closeSidebar() {
  document.getElementById('hamburgerBtn')?.classList.remove('open');
  document.querySelector('.sidebar')?.classList.remove('mobile-open');
  document.getElementById('sidebarOverlay')?.classList.remove('open');
}

(function() {
  const btn = document.getElementById('hamburgerBtn');
  const sidebar = document.querySelector('.sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const opening = !sidebar.classList.contains('mobile-open');
    btn.classList.toggle('open', opening);
    sidebar.classList.toggle('mobile-open', opening);
    overlay.classList.toggle('open', opening);
  });
  overlay.addEventListener('click', closeSidebar);
  // Close sidebar when a nav item is clicked (mobile UX)
  document.querySelectorAll('.nav-item').forEach((el) => {
    el.addEventListener('click', closeSidebar);
  });
})();

// ===== ACCOUNT POPOVER =====
// The profile card at the foot of the sidebar opens My Profile / Logout. It is
// a desktop affordance only: the mobile drawer puts both actions on the surface
// (its header opens the profile, its footer logs out), so nothing here runs
// there - the card itself is display:none below 768px.
(function() {
  const card = document.getElementById('sbProfile');
  const menu = document.getElementById('sbMenu');
  if (!card || !menu) return;

  const setOpen = (open) => {
    menu.hidden = !open;
    card.setAttribute('aria-expanded', String(open));
  };

  card.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(menu.hidden);
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !menu.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) setOpen(false);
  });

  const openMine = (e) => {
    e?.preventDefault();
    setOpen(false);
    closeSidebar();
    // A staff member's account lives in Settings; a member's is their profile.
    if (isStaff()) navigate('clubSettings', { settingsTab: 'account' });
    else if (state.currentUser?.playerId) openPlayerProfile(state.currentUser.playerId);
  };
  document.getElementById('sbMenuProfile')?.addEventListener('click', openMine);
  // The drawer header is the same action, without a popover in the way.
  document.getElementById('sbDrawerProfile')?.addEventListener('click', openMine);
  document.getElementById('saDrawerAccount')?.addEventListener('click', openMine);

  const openSettings = (e) => {
    e.preventDefault();
    setOpen(false);
    closeSidebar();
    navigate('settings');
  };
  document.getElementById('sbMenuSettings')?.addEventListener('click', openSettings);
  document.getElementById('sbDrawerSettings')?.addEventListener('click', openSettings);
})();

// The member's name and photo on the sidebar card and the drawer header.
// Painted at start-up, and again when Settings saves either.
function paintAccountCard() {
  if (isStaff()) {
    // Staff get the members' card with their initials and the word Staff.
    const name = state.currentUser.name || 'Staff';
    const av = document.getElementById('sbProfileAvatar');
    av.className = 'sb-profile-avatar sb-profile-avatar--staff';
    av.textContent = playerInitials(name);
    av.removeAttribute('style');
    document.getElementById('sbProfileName').textContent = name;
    document.getElementById('sbProfileRole').textContent = 'Staff';
    document.getElementById('saDrawerAccountName').textContent = name;
    return;
  }
  if (isAdmin() || !state.currentUser?.playerId) return;
  const who = { name: state.currentUser.name, photo_path: state.currentUser.photo_path };
  // avatarHTML has no id of its own; the card keeps its id so it can be painted again.
  const withId = (id, cls) => avatarHTML(who, cls).replace('<div ', `<div id="${id}" `);
  document.getElementById('sbProfileAvatar').outerHTML = withId('sbProfileAvatar', 'sb-profile-avatar');
  document.getElementById('sbDrawerAvatar').outerHTML = withId('sbDrawerAvatar', 'sb-drawer-avatar');
  document.getElementById('sbProfileName').textContent = who.name || 'My account';
  document.getElementById('sbDrawerName').textContent = who.name || 'My account';
}

// Expose to window for onclick attributes in dynamically generated HTML
window.paintAccountCard = paintAccountCard;
window.modal = modal;
window.navigate = navigate;
window.openPlayerProfile = openPlayerProfile;
window.openReportScoreModal = openReportScoreModal;
window.openPickupGameModal = openPickupGameModal;
window.openMatchCard = openMatchCard;

// Any element carrying data-match opens that match's card. Delegated once here
// rather than bound per page, so a new surface only has to render the
// attribute. A click on a player link, a button or a link inside the row keeps
// its own meaning.
document.addEventListener('click', (e) => {
  if (e.target.closest('.nav-player-link, button, a, input, select')) return;
  const el = e.target.closest('[data-match], [data-match-id]');
  const id = el?.dataset.match || el?.dataset.matchId;
  if (!id) return;
  openMatchCard(id);
});
window.setRouteUrl = setRouteUrl;
// Called by other modules after a score is recorded; each loads its page first.
window.renderReportScore = (...a) => PAGES.reportScore().then((m) => m.renderReportScore(...a));
window.renderLadder = (...a) => PAGES.ladder().then((m) => m.renderLadder(...a));
window.renderDashboard = (...a) => PAGES.dashboard().then((m) => m.renderDashboard(...a));
// A tournament match's score is entered in the bracket's own modal. Until the
// tournaments page has loaded, load it and hand over to the real one it sets.
if (!window.openTournamentScore) {
  window.openTournamentScore = (id) => PAGES.tournaments().then(() => window.openTournamentScore(id));
}

// ===== INIT =====
window.addEventListener('DOMContentLoaded', async () => {
  // The offline shell (public/sw.js). Registration is best effort: a browser
  // without service workers, or a file:// test page, simply goes without.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker?.register('/sw.js').catch(() => {});
  }

  // The first entry is the app's base: Back from here leaves the app.
  history.replaceState({ app: true, depth: 0 }, '', location.pathname + location.search);

  try {
    state.currentUser = await fetch('/api/me').then((r) => r.json());
  } catch (_) {}

  // An admin looking through a member's eyes gets a bar they cannot miss and a
  // one-click way back. Everything else on the page behaves exactly as it does
  // for that member, which is the point.
  if (state.currentUser?.viewing_as) {
    const bar = document.getElementById('viewAsBar');
    document.getElementById('viewAsName').textContent = state.currentUser.viewing_as;
    bar.hidden = false;
    document.body.classList.add('is-viewing-as');
    document.getElementById('viewAsExit').addEventListener('click', async () => {
      try {
        await window.api.returnToAdmin();
        location.href = '/';
      } catch (e) {
        toast(e.message || 'Could not switch back.', 'error');
      }
    });
  }

  // The sidebar's footer card and its mobile drawer header are chosen by this
  // class, so a role only has to be decided once.
  const sidebar = document.querySelector('.sidebar');
  sidebar.classList.toggle('sb-role-admin', isAdmin() && !isStaff());
  sidebar.classList.toggle('sb-role-staff', isStaff());
  sidebar.classList.toggle('sb-role-player', !isAdmin());
  if (isStaff()) {
    // The account menu reads My account, Logout; members' Settings is not theirs.
    document.getElementById('sbMenuProfile').lastChild.textContent = ' My account ';
    document.getElementById('sbMenuSettings').hidden = true;
    document.getElementById('sbDrawerSettings').hidden = true;
    document.getElementById('saDrawerAccount').hidden = false;
  }

  paintAccountCard();

  // Court booking is for members, and only for them: an admin account is not a
  // player, so it never gets the tab even though requireMember lets admins
  // through the API.
  if (!isAdmin() && isMember()) {
    document.getElementById('navCourtBooking').style.display = '';
  }

  // Find a Match books courts, so it is for members too; the club side gets
  // its view of who is searching with the court schedule permission.
  if ((!isAdmin() && isMember()) || (isAdmin() && can('schedule'))) {
    document.getElementById('navFindMatch').style.display = '';
  }

  // Tournaments are for everyone: members sign up from there.
  document.getElementById('navTournaments').style.display = '';

  // Show admin-only nav items, and the group heading that labels them.
  if (isAdmin()) {
    if (can('schedule')) document.getElementById('navSchedule').style.display = '';
    document.getElementById('navClubSettings').style.display = '';
    document.getElementById('sbGroupAdmin').style.display = '';
  }

  // Dots for whatever has been posted since this member last looked.
  paintNav();

  state.players = await window.api.getPlayers();

  // Open the page the address names: a refresh stays where it was, and a link
  // someone was sent opens on that page.
  try { sessionStorage.removeItem('navState'); } catch (_) { /* storage off */ }
  await routeFromUrl();
});
