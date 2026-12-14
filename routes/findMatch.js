const express = require('express');
const { getDB } = require('../database/db');
const fam = require('../services/findMatchService');
const { wrap, requireAuth, requireMember, requirePerm } = require('../middleware');
const { audit } = require('../lib/audit');

const router = express.Router();

// ===== THE PLAYER'S SIDE =====
// A member's own answers, search and matches. Find a Match books courts, so
// it is a members' feature, like booking one by hand.

function _me(req, res) {
  const playerId = req.session?.playerId;
  if (!playerId) {
    res.status(403).json({ error: 'Find a Match is for players.' });
    return null;
  }
  return playerId;
}

router.get('/find-match', requireAuth, requireMember, wrap(async (req, res) => {
  const me = _me(req, res);
  if (!me) return;
  res.json(fam.playerStatus(me));
}));

router.put('/find-match/prefs', requireAuth, requireMember, wrap(async (req, res) => {
  const me = _me(req, res);
  if (!me) return;
  const { presets, hours, custom, range, noticeHours, courts } = req.body || {};
  fam.savePrefs(me, { presets, hours, custom: !!custom, range, noticeHours, courts });
  res.json(fam.playerStatus(me));
}));

router.post('/find-match/search', requireAuth, requireMember, wrap(async (req, res) => {
  const me = _me(req, res);
  if (!me) return;
  fam.startSearch(me);
  res.json(fam.playerStatus(me));
}));

router.delete('/find-match/search', requireAuth, requireMember, wrap(async (req, res) => {
  const me = _me(req, res);
  if (!me) return;
  fam.cancelSearch({ playerId: me });
  res.json(fam.playerStatus(me));
}));

// ===== THE CLUB'S SIDE =====
// Who is searching and what has been booked. Cancelling a match frees its
// court, so it sits with the court schedule permission.

router.get('/find-match/admin/searching', requireAuth, requirePerm('schedule'), wrap(async (req, res) => {
  res.json(fam.listSearching());
}));

router.get('/find-match/admin/matches', requireAuth, requirePerm('schedule'), wrap(async (req, res) => {
  const { q = '', status = 'all', page = 1 } = req.query;
  res.json(fam.listMatches({ q: String(q), status: String(status), page: Number(page) || 1 }));
}));

router.get('/find-match/admin/matches/:id/card', requireAuth, requirePerm('schedule'), wrap(async (req, res) => {
  const card = fam.matchCard(Number(req.params.id));
  if (!card) return res.status(404).json({ error: 'Match not found.' });
  res.json(card);
}));

const _nameOf = (id) => getDB().prepare('SELECT p.name FROM fam_searches s JOIN players p ON p.id = s.player_id WHERE s.id = ?').get(id)?.name || 'a player';
const _matchNames = (id) => {
  const m = getDB().prepare(`SELECT p1.name AS a, p2.name AS b FROM fam_matches m JOIN players p1 ON p1.id = m.player1_id
    JOIN players p2 ON p2.id = m.player2_id WHERE m.id = ?`).get(id);
  return m ? `${m.a} vs ${m.b}` : 'a match';
};

router.post('/find-match/admin/searches/:id/cancel', requireAuth, requirePerm('schedule'),
  audit('schedule', (req) => `Cancelled ${_nameOf(Number(req.params.id))}'s Find a Match search`),
  wrap(async (req, res) => {
    if (!fam.cancelSearch({ searchId: Number(req.params.id) })) return res.status(404).json({ error: 'That search has already ended.' });
    res.json({ ok: true });
  }));

router.post('/find-match/admin/matches/:id/cancel', requireAuth, requirePerm('schedule'),
  audit('schedule', (req) => `Cancelled the Find a Match match ${_matchNames(Number(req.params.id))}`),
  wrap(async (req, res) => {
    if (!fam.cancelMatch(Number(req.params.id))) return res.status(404).json({ error: 'That match is not booked any more.' });
    res.json({ ok: true });
  }));

module.exports = router;
