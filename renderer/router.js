// ===== ADDRESSES =====
// Every page has its own address, so the browser's back and forward buttons,
// a refresh and a link someone was sent all land on the same page. Records
// use their database id, which every player, league, tournament and event has
// always had, so nothing created before this needed changing.
//
//   /                         dashboard
//   /ladder                   ladder
//   /find-match               Find a Match
//   /leagues, /leagues/new, /leagues/:id
//   /tournaments, /tournaments/new, /tournaments/:id
//   /events, /events/:id
//   /book                     book a court (members)
//   /players, /players/:id
//   /activity                 club activity
//   /schedule                 the court schedule (club side)
//   /club-settings, /club-settings/:tab, /club-settings/staff/new, /club-settings/staff/:id
//   /report-score             (?match=:id opens on that match)
//   /settings                 a member's own settings

const SIMPLE = {
  dashboard: '/', ladder: '/ladder', findMatch: '/find-match', leagues: '/leagues', createLeague: '/leagues/new',
  tournaments: '/tournaments', createTournament: '/tournaments/new', events: '/events', courtBooking: '/book',
  players: '/players', activity: '/activity', schedule: '/schedule', settings: '/settings', reportScore: '/report-score',
};

/** The address of `page` as `st` (the app state, after navigate set it) describes it. */
export function pathFor(page, st) {
  switch (page) {
    case 'leagueDetail': return st.currentLeague?.id != null ? `/leagues/${st.currentLeague.id}` : '/leagues';
    case 'tournamentDetail': return st.currentTournamentId != null ? `/tournaments/${st.currentTournamentId}` : '/tournaments';
    case 'playerProfile': return st.currentPlayer?.id != null ? `/players/${st.currentPlayer.id}` : '/players';
    case 'events':
    case 'eventDetail': return st.currentEventId != null ? `/events/${st.currentEventId}` : '/events';
    case 'clubSettings': return st.settingsTab ? `/club-settings/${encodeURIComponent(st.settingsTab)}` : '/club-settings';
    case 'staffMember': return st.currentStaffId != null ? `/club-settings/staff/${st.currentStaffId}` : '/club-settings/staff/new';
    case 'reportScore': return st.reportMatchId != null ? `/report-score?match=${st.reportMatchId}` : '/report-score';
    default: return SIMPLE[page] || '/';
  }
}

const _id = (s) => (/^\d+$/.test(s || '') ? Number(s) : null);

/**
 * The page an address names, and what it needs: `{ page, params, load }`.
 * `load` says which record has to be fetched before the page can draw:
 * 'player' or 'league' (the other pages fetch their own from an id).
 * An address the app does not know is the dashboard.
 */
export function parse(pathname, search = '') {
  const parts = String(pathname || '/').replace(/\/+$/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const q = new URLSearchParams(search);
  const [a, b, c] = parts;
  if (!a) return { page: 'dashboard', params: {} };
  switch (a) {
    case 'ladder': return { page: 'ladder', params: {} };
    case 'find-match': return { page: 'findMatch', params: {} };
    case 'book': return { page: 'courtBooking', params: {} };
    case 'activity': return { page: 'activity', params: {} };
    case 'schedule': return { page: 'schedule', params: {} };
    case 'settings': return { page: 'settings', params: {} };
    case 'report-score': return { page: 'reportScore', params: _id(q.get('match')) != null ? { matchId: _id(q.get('match')) } : {} };
    case 'leagues':
      if (b === 'new') return { page: 'createLeague', params: {} };
      return _id(b) != null ? { page: 'leagueDetail', params: { leagueId: _id(b) }, load: 'league' } : { page: 'leagues', params: {} };
    case 'tournaments':
      if (b === 'new') return { page: 'createTournament', params: {} };
      return _id(b) != null ? { page: 'tournamentDetail', params: { tournamentId: _id(b) } } : { page: 'tournaments', params: {} };
    case 'events':
      return _id(b) != null ? { page: 'events', params: { eventId: _id(b) } } : { page: 'events', params: {} };
    case 'players':
      return _id(b) != null ? { page: 'playerProfile', params: { playerId: _id(b) }, load: 'player' } : { page: 'players', params: {} };
    case 'club-settings':
      if (b === 'staff') return { page: 'staffMember', params: { staffId: _id(c) } };
      return { page: 'clubSettings', params: b ? { settingsTab: b } : {} };
    default: return { page: 'dashboard', params: {} };
  }
}

/** Where a detail page's Back goes when there is no in-app page behind it. */
export const PARENT = {
  leagueDetail: 'leagues', createLeague: 'leagues', tournamentDetail: 'tournaments', createTournament: 'tournaments',
  playerProfile: 'players', staffMember: 'clubSettings', eventDetail: 'events',
};
