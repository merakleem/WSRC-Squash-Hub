// ===== WEB API SHIM =====
// Active when running in browser (not Electron). Sets window.api as a side effect.
if (typeof window !== 'undefined' && !window.api) {
  let _csrfToken = null;

  async function _ensureCsrf() {
    if (_csrfToken) return;
    const r = await fetch('/api/me');
    if (r.ok) {
      const data = await r.json();
      _csrfToken = data.csrf || null;
    }
  }

  async function _apiFetch(method, url, body = null) {
    if (method !== 'GET' && method !== 'HEAD') await _ensureCsrf();
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (method !== 'GET' && method !== 'HEAD' && _csrfToken) {
      opts.headers['X-CSRF-Token'] = _csrfToken;
    }
    const r = await fetch(url, opts);
    const data = await r.json();
    if (!r.ok) {
      // `field` names the input a validation error belongs to, when it has one.
      const err = new Error(data.error || 'Request failed');
      if (data.field) err.field = data.field;
      throw err;
    }
    return data;
  }

  window.api = {
    getPlayers:       ()  => _apiFetch('GET',    '/api/players'),
    addPlayer:        (d) => _apiFetch('POST',   '/api/players', d),
    updatePlayer:     (d) => _apiFetch('PUT',    `/api/players/${d.id}`, d),
    deletePlayer:     (id)=> _apiFetch('DELETE', `/api/players/${id}`),
    setPlayersMembership: (d) => _apiFetch('POST', '/api/players/membership', d),
    bulkPatchPlayers: (d) => _apiFetch('POST', '/api/players/bulk', d),
    bulkSendInvites:  (d) => _apiFetch('POST', '/api/players/send-invite', d),

    // Unread markers: stamps a tab as opened, answering with the stamp it
    // replaced so the list can mark what the dot pointed at.
    markTabOpened:    (tab) => _apiFetch('PATCH', `/api/me/opened/${tab}`),

    getLeagues:       ()  => _apiFetch('GET',    '/api/leagues'),
    getLeague:        (id)=> _apiFetch('GET',    `/api/leagues/${id}`),
    createLeague:     (d) => _apiFetch('POST',   '/api/leagues', d),
    deleteLeague:     (id)=> _apiFetch('DELETE', `/api/leagues/${id}`),
    endLeague:        (id)=> _apiFetch('PUT',    `/api/leagues/${id}/end`),
    // Upcoming leagues: announced, open for signups, not yet built.
    announceLeague:   (d) => _apiFetch('POST',   '/api/leagues/upcoming', d),
    editAnnouncement: (id, d) => _apiFetch('PUT', `/api/leagues/${id}/announcement`, d),
    signUpForLeague:  (id)=> _apiFetch('POST',   `/api/leagues/${id}/signup`),
    withdrawFromLeague: (id) => _apiFetch('DELETE', `/api/leagues/${id}/signup`),
    addLeagueSignup:  (id, playerId) => _apiFetch('POST', `/api/leagues/${id}/signups`, { playerId }),
    removeLeagueSignup: (id, playerId) => _apiFetch('DELETE', `/api/leagues/${id}/signups/${playerId}`),

    viewAsPlayer:     (id)=> _apiFetch('POST',   `/api/players/${id}/view-as`),
    returnToAdmin:    ()  => _apiFetch('POST',   '/api/return-to-admin'),
    getMatchCard:     (id)=> _apiFetch('GET',    `/api/matches/${id}/card`),
    reportMatchScore: (id, d) => _apiFetch('PUT', `/api/matches/${id}/player-score`, d),
    getReportable:    ()  => _apiFetch('GET',    '/api/my-matches/reportable'),
    updateMatchScore: (d) => _apiFetch('PUT',    `/api/matches/${d.matchId}/score`, d),
    unskipMatch:      (id)=> _apiFetch('PUT',    `/api/matches/${id}/unskip`),
    setMatchSub:      (d) => _apiFetch('PUT',    `/api/matches/${d.matchId}/sub`, d),
    removeMatchSub:   (d) => _apiFetch('DELETE', `/api/matches/${d.matchId}/sub`, d),
    setSubRemaining:  (d) => _apiFetch('PUT',    `/api/leagues/${d.leagueId}/sub-remaining`, d),
    getValidConfigs:  (n) => _apiFetch('GET',    `/api/configs/${n}`),

    getLadder:        ()    => _apiFetch('GET', '/api/ladder'),
    getLadderForSeason: (seasonId) => _apiFetch('GET', `/api/ladder/season${seasonId ? `?season=${seasonId}` : ''}`),
    getPlayerHistory: (id)  => _apiFetch('GET', `/api/players/${id}/history`),
    getPlayerRecords:       ()  => _apiFetch('GET', '/api/players/records'),
    getVerifiedPlayerCount: ()  => _apiFetch('GET', '/api/players/verified-count'),
    replacePlayer:    (d)   => _apiFetch('POST', `/api/leagues/${d.leagueId}/replace-player`, d),
    previewAddPair: (leagueId, d) => _apiFetch('POST', `/api/leagues/${leagueId}/pairs/preview`, d),
    addPair:        (leagueId, d) => _apiFetch('POST', `/api/leagues/${leagueId}/pairs`, d),
    replacePairPlayer: ({ leagueId, pairId, oldPlayerId, newPlayerId }) => _apiFetch('POST', `/api/leagues/${leagueId}/replace-pair-player`, { pairId, oldPlayerId, newPlayerId }),
    updateMatchTiming:(d)   => _apiFetch('PUT',  `/api/matches/${d.matchId}/timing`, d),
    sendInvite:        (id) => _apiFetch('POST', `/api/players/${id}/send-invite`),
    sendReset:         (id) => _apiFetch('POST', `/api/players/${id}/send-reset`),

    // The signed-in member's own Settings.
    getMySettings:        ()  => _apiFetch('GET',    '/api/me/settings'),
    saveMyProfile:        (d) => _apiFetch('PUT',    '/api/me/profile', d),
    setMyNotification:    (key, value) => _apiFetch('PUT', '/api/me/notifications', { key, value }),
    changeMyEmail:        (email) => _apiFetch('POST', '/api/me/email', { email }),
    resendMyEmailChange:  ()  => _apiFetch('POST',   '/api/me/email/resend'),
    cancelMyEmailChange:  ()  => _apiFetch('DELETE', '/api/me/email'),
    sendMyPasswordReset:  ()  => _apiFetch('POST',   '/api/me/password-reset'),

    // Staff accounts (the admin account), a staff member's own account, the activity log.
    getStaff:             ()  => _apiFetch('GET',    '/api/staff'),
    getStaffMember:       (id) => _apiFetch('GET',   `/api/staff/${id}`),
    inviteStaff:          (d) => _apiFetch('POST',   '/api/staff', d),
    updateStaff:          (id, d) => _apiFetch('PUT', `/api/staff/${id}`, d),
    resendStaffInvite:    (id) => _apiFetch('POST',  `/api/staff/${id}/resend-invite`),
    cancelStaffInvite:    (id) => _apiFetch('DELETE', `/api/staff/${id}`),
    disableStaff:         (id) => _apiFetch('POST',  `/api/staff/${id}/disable`),
    enableStaff:          (id) => _apiFetch('POST',  `/api/staff/${id}/enable`),
    sendStaffReset:       (id) => _apiFetch('POST',  `/api/staff/${id}/reset`),
    getActivityLog:       (q) => _apiFetch('GET',    `/api/activity-log?${new URLSearchParams(q)}`),
    getActivityLogFilters: () => _apiFetch('GET',    '/api/activity-log/filters'),
    getMyAccount:         ()  => _apiFetch('GET',    '/api/account'),
    saveMyAccount:        (d) => _apiFetch('PUT',    '/api/account', d),
    // Both hand this device a fresh session, with a fresh CSRF token to fetch.
    changeMyPassword:     async (d) => { const r = await _apiFetch('POST', '/api/account/password', d); _csrfToken = null; return r; },
    signOutEverywhere:    async ()  => { const r = await _apiFetch('POST', '/api/account/sign-out-all'); _csrfToken = null; return r; },
    newBackupCodes:       ()  => _apiFetch('POST',   '/api/account/backup-codes'),
    turnOffTwoStep:       ()  => _apiFetch('POST',   '/api/account/two-step/off'),
    setPlayerPhoto:    (id, image) => _apiFetch('PUT',    `/api/players/${id}/photo`, { image }),
    deletePlayerPhoto: (id) => _apiFetch('DELETE', `/api/players/${id}/photo`),
    getSettings:       ()   => _apiFetch('GET', '/api/settings'),
    updateSettings:    (d)  => _apiFetch('PUT', '/api/settings', d),
    getSeasons:          ()  => _apiFetch('GET', '/api/seasons'),
    getSeasonSettings:   ()  => _apiFetch('GET', '/api/seasons/settings'),
    updateSeasonSettings:(d) => _apiFetch('PUT', '/api/seasons/settings', d),
    reportPlayerScore: (d)  => _apiFetch('PUT',  `/api/matches/${d.matchId}/player-score`, d),
    logPickupGame:     (d)  => _apiFetch('POST',   '/api/matches/pickup', d),
    deletePickupMatch: (id) => _apiFetch('DELETE', `/api/matches/pickup/${id}`),
    logDoublesMatch:    (d)  => _apiFetch('POST',   '/api/matches/doubles', d),
    deleteDoublesMatch: (id) => _apiFetch('DELETE', `/api/matches/doubles/${id}`),
    getPlayerDoubles:   (id)     => _apiFetch('GET',    `/api/players/${id}/doubles`),
    getDoublesLadderForSeason: (season) => _apiFetch('GET', `/api/ladder/doubles/season${season ? `?season=${encodeURIComponent(season)}` : ''}`),
    getActivity:        (days) => _apiFetch('GET', `/api/activity${days ? `?days=${days}` : ''}`),
    getCourts:          ()        => _apiFetch('GET',    '/api/courts'),
    addCourt:           (d)       => _apiFetch('POST',   '/api/courts', d),
    updateCourt:        (id, d)   => _apiFetch('PUT',    `/api/courts/${id}`, d),
    deleteCourt:        (id)      => _apiFetch('DELETE', `/api/courts/${id}`),
    getSchedule:        (date)    => _apiFetch('GET',    `/api/schedule?date=${date}`),
    getBookingTypes:    ()        => _apiFetch('GET',    '/api/booking-types'),
    addBookingType:     (d)       => _apiFetch('POST',   '/api/booking-types', d),
    updateBookingType:  (id, d)   => _apiFetch('PUT',    `/api/booking-types/${id}`, d),
    deleteBookingType:  (id)      => _apiFetch('DELETE', `/api/booking-types/${id}`),
    // ---- Events ----
    // The admin puts a member on an event; guests stay the member's own call.
    addEventSignup:       (id, playerId) => _apiFetch('POST', `/api/events/${id}/signups`, { playerId }),
    getEvents:            (scope)   => _apiFetch('GET',    `/api/events?scope=${scope || 'upcoming'}`),
    getEvent:             (id)      => _apiFetch('GET',    `/api/events/${id}`),
    createEvent:          (d)       => _apiFetch('POST',   '/api/events', d),
    updateEvent:          (id, d)   => _apiFetch('PUT',    `/api/events/${id}`, d),
    deleteEvent:          (id)      => _apiFetch('DELETE', `/api/events/${id}`),
    signUpForEvent:       (id, d)   => _apiFetch('POST',   `/api/events/${id}/signup`, d),
    updateEventSignup:    (id, d)   => _apiFetch('PUT',    `/api/events/${id}/signup`, d),
    withdrawFromEvent:    (id)      => _apiFetch('DELETE', `/api/events/${id}/signup`),
    removeEventAttendee:  (id, pid) => _apiFetch('DELETE', `/api/events/${id}/signups/${pid}`),
    searchLinkables:      (q)       => _apiFetch('GET',    `/api/events/linkables?q=${encodeURIComponent(q || '')}`),

    getTournaments:          ()        => _apiFetch('GET',    '/api/tournaments'),
    getTournament:           (id)      => _apiFetch('GET',    `/api/tournaments/${id}`),
    announceTournament:      (d)       => _apiFetch('POST',   '/api/tournaments/upcoming', d),
    editTournamentAnnouncement: (id, d) => _apiFetch('PUT',   `/api/tournaments/${id}/announcement`, d),
    signUpForTournament:     (id)      => _apiFetch('POST',   `/api/tournaments/${id}/signup`),
    withdrawFromTournament:  (id)      => _apiFetch('DELETE', `/api/tournaments/${id}/signup`),
    addTournamentSignup:     (id, pid) => _apiFetch('POST',   `/api/tournaments/${id}/signups`, { playerId: pid }),
    removeTournamentSignup:  (id, pid) => _apiFetch('DELETE', `/api/tournaments/${id}/signups/${pid}`),
    checkTournamentSchedule: (d)       => _apiFetch('POST',   '/api/tournaments/check-schedule', d),
    createTournament:        (d)       => _apiFetch('POST',   '/api/tournaments', d),
    updateTournamentSchedule: (id, d)  => _apiFetch('PUT',    `/api/tournaments/${id}/schedule`, d),
    deleteTournament:        (id)      => _apiFetch('DELETE', `/api/tournaments/${id}`),
    replaceTournamentPlayer: (id, d)   => _apiFetch('POST',   `/api/tournaments/${id}/replace`, d),
    withdrawTournamentPlayer: (id, pid) => _apiFetch('POST',  `/api/tournaments/${id}/withdraw`, { playerId: pid }),
    messageTournamentPlayers: (id, d)  => _apiFetch('POST',   `/api/tournaments/${id}/message`, d),
    bulkInviteTournament:    (id)      => _apiFetch('POST',   `/api/tournaments/${id}/bulk-invite`),
    updateTournamentScore:         (id, d) => _apiFetch('PUT',    `/api/tournament-matches/${id}/score`, d),
    reportTournamentPlayerScore:   (id, d) => _apiFetch('PUT',    `/api/tournament-matches/${id}/player-score`, d),
    clearTournamentScore:          (id)    => _apiFetch('DELETE', `/api/tournament-matches/${id}/score`),
    messageLeaguePlayers: (id, d) => _apiFetch('POST',   `/api/leagues/${id}/message`, d),
    messagePlayer:        (id, d) => _apiFetch('POST',   `/api/players/${id}/message`, d),
    bulkInviteLeague:     (id)    => _apiFetch('POST',   `/api/leagues/${id}/bulk-invite`),
    createReservation:  (d)       => _apiFetch('POST',   '/api/reservations', d),
    releaseReservation: (id)      => _apiFetch('DELETE', `/api/reservations/${id}`),
    getMyBookings:      ()        => _apiFetch('GET',    '/api/my-bookings'),
    getSuggestedSlot:   ()        => _apiFetch('GET',    '/api/bookings/suggest-slot'),
    confirmBooking:     (d)       => _apiFetch('POST',   '/api/player-bookings', d),
    updateMyBooking:    (id, d)   => _apiFetch('PUT',    `/api/player-bookings/${id}`, d),
    cancelMyBooking:    (id)      => _apiFetch('DELETE', `/api/player-bookings/${id}`),
    addBooking:         (d)       => _apiFetch('POST',   '/api/bookings', d),
    addRepeatBookings:  (d)       => _apiFetch('POST',   '/api/bookings/repeat', d),
    updateBooking:      (id, d)   => _apiFetch('PUT',    `/api/bookings/${id}`, d),
    deleteBooking:      (id, opts) => {
      const qs = opts ? '?' + new URLSearchParams(opts).toString() : '';
      return _apiFetch('DELETE', `/api/bookings/${id}${qs}`);
    },

    // Find a Match
    getFindMatch:        ()        => _apiFetch('GET',    '/api/find-match'),
    saveFindMatchPrefs:  (d)       => _apiFetch('PUT',    '/api/find-match/prefs', d),
    startFindMatch:      ()        => _apiFetch('POST',   '/api/find-match/search'),
    cancelFindMatch:     ()        => _apiFetch('DELETE', '/api/find-match/search'),
    famSearching:        ()        => _apiFetch('GET',    '/api/find-match/admin/searching'),
    famMatches:          (o = {})  => _apiFetch('GET',    `/api/find-match/admin/matches?${new URLSearchParams(o).toString()}`),
    famMatchCard:        (id)      => _apiFetch('GET',    `/api/find-match/admin/matches/${id}/card`),
    famCancelSearch:     (id)      => _apiFetch('POST',   `/api/find-match/admin/searches/${id}/cancel`),
    famCancelMatch:      (id)      => _apiFetch('POST',   `/api/find-match/admin/matches/${id}/cancel`),
  };
}
