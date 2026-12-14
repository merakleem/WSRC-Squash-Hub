// ===== FIND A MATCH =====
// A player saves when they can play and how close a match they want, then
// presses Find a match. Every hour the matcher pairs whoever is searching and
// books them a court. The rules, as agreed with the club:
//
//   Must:    each player's rating range includes the other's rating, and they
//            share at least one free hour.
//   Order:   whoever has waited longest is matched first; among the players
//            who fit them, the one who has waited longest, then the closest
//            rating. No rematch rule: two people who just played can play
//            again if nobody else fits.
//   Court:   the earliest hour they share, no sooner than either player's
//            notice and within the booking limit, on an open court (preferred
//            courts first). A pair with no open court is skipped and the next
//            candidate tried.
//   Ends:    a search ends when it is matched, cancelled, or after the search
//            length with no match.
//
// The numbers are club settings (see DEFAULTS). Times a search starts and ends
// are UTC instants; court times are club wall-clock, like every booking.

const { getDB } = require('../database/db');
const log = require('../lib/log');
const { clubNow } = require('../lib/clock');
const { readDay } = require('../lib/courtSuggestion');
const bookingModel = require('../models/bookingModel');
const settingsModel = require('../models/settingsModel');

const DEFAULTS = {
  fam_close_band: 100,
  fam_wide_band: 250,
  fam_search_days: 7,
  fam_booking_limit_days: 14,
  fam_match_minutes: 60,
};
function config() {
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) {
    const n = Number(settingsModel.getSetting(k, null));
    out[k] = Number.isFinite(n) && n > 0 ? n : v;
  }
  return out;
}

// ----- Time presets: the tiles on the setup screen -----
const WD = [0, 1, 2, 3, 4];
const WE = [5, 6];
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const PRESETS = {
  early: { days: WD, hours: span(6, 8) },
  morn: { days: WD, hours: span(9, 10) },
  lunch: { days: WD, hours: span(11, 13) },
  aft: { days: WD, hours: span(14, 16) },
  eve: { days: WD, hours: span(17, 20) },
  late: { days: WD, hours: span(21, 22) },
  wkm: { days: WE, hours: span(6, 11) },
  wka: { days: WE, hours: span(12, 16) },
  wke: { days: WE, hours: span(17, 20) },
  wkl: { days: WE, hours: span(21, 22) },
};
const FIRST_HOUR = 6;
const LAST_HOUR = 22; // last start: a 60-minute match ends by 23:00
const NOTICE_CHOICES = [12, 24, 48, 72];

function hoursForPresets(presets) {
  const out = new Set();
  for (const id of presets) {
    const p = PRESETS[id];
    if (!p) continue;
    for (const d of p.days) for (const h of p.hours) out.add(`${d}-${h}`);
  }
  return [...out];
}

function _err(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ----- Ratings -----
// The rating the ladder shows, for everyone with a player row: a rated
// ladder's replay where there is one (including players who have not played
// yet, at their seed), otherwise the seed alone from their Club Locker rating.
function ratings() {
  const ladderModel = require('../models/ladderModel');
  const seasonModel = require('../models/seasonModel');
  const elo = require('../lib/elo');
  const settings = seasonModel.getSettings();
  const season = seasonModel.getAllSeasons().find((s) => s.is_current) || null;
  const map = new Map();
  if (season && season.ladder_system === 'elo') {
    for (const r of ladderModel.computeEloLadder(season.key, settings, null, { includeHidden: true, withRankChange: false })) {
      map.set(r.id, { rating: r.rating, onLadder: !r.unranked });
    }
  }
  const cfg = elo.config(settings);
  // Without a rated ladder, anyone who has played a match counts as on it.
  const played = ladderModel.getLastMatchDates();
  for (const p of getDB().prepare('SELECT id, club_locker_rating FROM players').all()) {
    if (!map.has(p.id)) map.set(p.id, { rating: Math.round(elo.seedRating({ clubLockerRating: p.club_locker_rating, unplayed: true }, cfg)), onLadder: !!played[p.id] });
  }
  // Ladder position among the players the ladder shows.
  [...map.entries()].filter(([, r]) => r.onLadder).sort((a, b) => b[1].rating - a[1].rating)
    .forEach(([, r], i) => { r.position = i + 1; });
  return map;
}

// ----- Preferences -----
function _parsePrefs(row) {
  if (!row) return null;
  const json = (s, d) => { try { return JSON.parse(s); } catch (_) { return d; } };
  return {
    hours: json(row.hours, []),
    presets: json(row.presets, []),
    custom: !!row.custom,
    range: row.range === 'wide' ? 'wide' : 'close',
    noticeHours: row.notice_hours,
    courts: row.courts ? json(row.courts, null) : null,
  };
}

function getPrefs(playerId) {
  return _parsePrefs(getDB().prepare('SELECT * FROM fam_prefs WHERE player_id = ?').get(playerId));
}

/**
 * Save a player's answers. Hours come from the ticked presets, or from the
 * custom grid when `custom` is set; either way at least one hour is needed.
 */
function savePrefs(playerId, { presets = [], hours = [], custom = false, range = 'close', noticeHours = 24, courts = null }) {
  const db = getDB();
  presets = Array.isArray(presets) ? presets.filter((p) => PRESETS[p]) : [];
  let list;
  if (custom) {
    list = (Array.isArray(hours) ? hours : []).filter((k) => {
      const m = /^([0-6])-(\d{1,2})$/.exec(String(k));
      return m && Number(m[2]) >= FIRST_HOUR && Number(m[2]) <= LAST_HOUR;
    });
    list = [...new Set(list)];
  } else {
    list = hoursForPresets(presets);
  }
  if (!list.length) throw _err('Pick at least one time you can play.');
  if (!['close', 'wide'].includes(range)) throw _err('Choose who you want to play.');
  noticeHours = Number(noticeHours);
  if (!NOTICE_CHOICES.includes(noticeHours)) throw _err('Choose how much notice you need.');
  let courtList = null;
  if (Array.isArray(courts) && courts.length) {
    const active = new Set(db.prepare('SELECT id FROM courts WHERE active = 1').all().map((c) => c.id));
    courtList = [...new Set(courts.map(Number))].filter((c) => active.has(c));
    if (!courtList.length) courtList = null;
  }
  db.prepare(`INSERT INTO fam_prefs (player_id, hours, presets, custom, range, notice_hours, courts, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT(player_id) DO UPDATE SET hours = excluded.hours, presets = excluded.presets, custom = excluded.custom,
      range = excluded.range, notice_hours = excluded.notice_hours, courts = excluded.courts, updated_at = excluded.updated_at`)
    .run(playerId, JSON.stringify(list), JSON.stringify(custom ? [] : presets), custom ? 1 : 0, range, noticeHours, courtList ? JSON.stringify(courtList) : null);
  return getPrefs(playerId);
}

// ----- Searches -----
const _iso = (d) => new Date(d).toISOString();

function activeSearch(playerId) {
  return getDB().prepare(`SELECT * FROM fam_searches WHERE player_id = ? AND status = 'searching'`).get(playerId) || null;
}

function startSearch(playerId, now = new Date()) {
  if (!getPrefs(playerId)) throw _err('Set up Find a Match first.');
  const existing = activeSearch(playerId);
  if (existing) return existing;
  const { fam_search_days: days } = config();
  const ends = new Date(now.getTime() + days * 86400000);
  const r = getDB().prepare(`INSERT INTO fam_searches (player_id, started_at, ends_at) VALUES (?, ?, ?)`)
    .run(playerId, _iso(now), _iso(ends));
  return getDB().prepare('SELECT * FROM fam_searches WHERE id = ?').get(r.lastInsertRowid);
}

function cancelSearch({ playerId = null, searchId = null }, now = new Date()) {
  const db = getDB();
  const row = searchId
    ? db.prepare(`SELECT * FROM fam_searches WHERE id = ? AND status = 'searching'`).get(searchId)
    : activeSearch(playerId);
  if (!row) return false;
  db.prepare(`UPDATE fam_searches SET status = 'cancelled', ended_at = ? WHERE id = ?`).run(_iso(now), row.id);
  return true;
}

// ----- Club time helpers -----
const _dayOfWeek = (iso) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
function _shift(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const _min = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const _hhmm = (h) => `${String(h).padStart(2, '0')}:00`;

function _playerBusy(playerId, date) {
  return getDB().prepare(`
    SELECT b.start_time, b.duration_minutes FROM bookings b
    JOIN booking_players bp ON bp.booking_id = b.id
    WHERE bp.player_id = ? AND b.date = ?`).all(playerId, date)
    .map((b) => ({ start: _min(b.start_time), end: _min(b.start_time) + Number(b.duration_minutes || 0) }));
}

/**
 * The earliest bookable hour for a pair: a start hour both have free, at
 * least each player's notice from now and inside the booking limit, on a
 * court the schedule shows free, with neither player already booked then.
 */
function findSlot(a, b, nowClub, cfg, dayCache) {
  const shared = new Set(a.prefs.hours.filter((k) => b.prefs.hours.includes(k)));
  if (!shared.size) return null;
  const nowMin = _min(nowClub.time);
  const earliest = nowMin + Math.max(a.prefs.noticeHours, b.prefs.noticeHours) * 60;
  const latest = nowMin + cfg.fam_booking_limit_days * 1440;
  const length = cfg.fam_match_minutes;
  const pref = [...new Set([...(a.prefs.courts || []), ...(b.prefs.courts || [])])];
  for (let i = 0; i <= cfg.fam_booking_limit_days; i++) {
    const date = _shift(nowClub.date, i);
    const dow = _dayOfWeek(date);
    for (let h = FIRST_HOUR; h <= LAST_HOUR; h++) {
      if (!shared.has(`${dow}-${h}`)) continue;
      const at = i * 1440 + h * 60;
      if (at < earliest || at >= latest) continue;
      const start = h * 60;
      const clash = (spans) => spans.some((s) => start < s.end && s.start < start + length);
      if (clash(_playerBusy(a.id, date)) || clash(_playerBusy(b.id, date))) continue;
      if (!dayCache.has(date)) dayCache.set(date, readDay(date));
      const { courts, spans } = dayCache.get(date);
      const free = courts.filter((c) => !spans.some((s) => s.courtIds.includes(c.id) && start < s.end && s.start < start + length));
      if (!free.length) continue;
      free.sort((x, y) => (pref.includes(x.id) ? 0 : 1) - (pref.includes(y.id) ? 0 : 1));
      return { date, startTime: _hhmm(h), court: free[0] };
    }
  }
  return null;
}

// ----- The matcher -----
/**
 * One round: end searches that ran out, then pair whoever is searching.
 * Returns what happened, for logs, tests and the emails sent after.
 */
async function runMatching({ now = new Date(), notify = true } = {}) {
  const db = getDB();
  const cfg = config();
  const nowIso = _iso(now);

  // Searches that ran their full length end now.
  const expired = db.prepare(`SELECT s.*, p.name, p.email FROM fam_searches s JOIN players p ON p.id = s.player_id
    WHERE s.status = 'searching' AND s.ends_at <= ?`).all(nowIso);
  for (const s of expired) db.prepare(`UPDATE fam_searches SET status = 'expired', ended_at = ? WHERE id = ?`).run(nowIso, s.id);

  const rows = db.prepare(`SELECT s.*, p.name, p.email FROM fam_searches s JOIN players p ON p.id = s.player_id
    WHERE s.status = 'searching' ORDER BY s.started_at ASC, s.id ASC`).all();
  const rate = rows.length > 1 ? ratings() : new Map();
  const queue = rows.map((s) => ({
    search: s, id: s.player_id, name: s.name, email: s.email,
    prefs: getPrefs(s.player_id), rating: rate.get(s.player_id)?.rating ?? null,
  })).filter((q) => q.prefs && q.rating != null);

  const nowClub = clubNow(now);
  const dayCache = new Map();
  const used = new Set();
  const made = [];
  const band = (q) => (q.prefs.range === 'wide' ? cfg.fam_wide_band : cfg.fam_close_band);

  for (const a of queue) {
    if (used.has(a.id)) continue;
    const candidates = queue
      .filter((b) => b !== a && !used.has(b.id))
      .filter((b) => {
        const gap = Math.abs(a.rating - b.rating);
        return gap <= band(a) && gap <= band(b) && a.prefs.hours.some((k) => b.prefs.hours.includes(k));
      })
      .sort((x, y) => x.search.started_at.localeCompare(y.search.started_at)
        || Math.abs(a.rating - x.rating) - Math.abs(a.rating - y.rating));
    for (const b of candidates) {
      const slot = findSlot(a, b, nowClub, cfg, dayCache);
      if (!slot) continue;
      const booking = await bookingModel.addBooking({
        courtId: slot.court.id, date: slot.date, startTime: slot.startTime,
        durationMinutes: cfg.fam_match_minutes, name: 'Find a Match',
        info: `${a.name} vs ${b.name}`, playerIds: [a.id, b.id], bookedBy: null,
      });
      dayCache.delete(slot.date);
      const waited = (q) => Math.round((now - new Date(q.search.started_at)) / 360000) / 10;
      const r = db.prepare(`INSERT INTO fam_matches (player1_id, player2_id, rating1, rating2, waited1_hours, waited2_hours,
        court_id, date, start_time, booking_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(a.id, b.id, a.rating, b.rating, waited(a), waited(b), slot.court.id, slot.date, slot.startTime, booking?.id ?? null);
      for (const q of [a, b]) {
        db.prepare(`UPDATE fam_searches SET status = 'matched', ended_at = ?, match_id = ? WHERE id = ?`).run(nowIso, r.lastInsertRowid, q.search.id);
        used.add(q.id);
      }
      made.push({ id: Number(r.lastInsertRowid), a, b, slot });
      break;
    }
  }

  if (notify) await _sendEmails(made, expired);
  if (made.length || expired.length) log.info({ matched: made.length, expired: expired.length, searching: queue.length }, 'find a match round');
  return { matched: made.map((m) => ({ id: m.id, players: [m.a.id, m.b.id], date: m.slot.date, startTime: m.slot.startTime, courtId: m.slot.court.id })), expired: expired.map((s) => s.player_id) };
}

async function _sendEmails(made, expired) {
  const email = require('../lib/email');
  if (!email.isConfigured() || (!made.length && !expired.length)) return;
  let url;
  try { url = `${email.appUrl(null)}/`; } catch (err) { log.warn({ err }, 'find a match emails skipped: no APP_URL'); return; }
  const messages = [];
  for (const m of made) {
    for (const [me, them, myRating, theirRating] of [[m.a, m.b, m.a.rating, m.b.rating], [m.b, m.a, m.b.rating, m.a.rating]]) {
      if (!me.email) continue;
      messages.push({ to: [me.email], ...email.findMatchFoundEmail({
        recipientName: me.name, opponentName: them.name, opponentRating: theirRating, myRating,
        courtName: m.slot.court.name, date: m.slot.date, startTime: m.slot.startTime, url,
      }) });
    }
  }
  for (const s of expired) {
    if (s.email) messages.push({ to: [s.email], ...email.findMatchNoneEmail({ recipientName: s.name, url }) });
  }
  try { await email.sendBatch(messages); } catch (err) { log.error({ err }, 'find a match emails failed'); }
}

// ----- Hourly schedule -----
let timer = null;
function _msToNextHour(now = new Date()) {
  const next = new Date(now);
  next.setUTCMinutes(0, 5, 0); // five seconds past the hour
  if (next <= now) next.setUTCHours(next.getUTCHours() + 1);
  return next - now;
}
function startMatcher() {
  if (process.env.FIND_A_MATCH_MATCHER === 'off') { log.info('find a match matcher is off'); return; }
  const tick = async () => {
    try { await runMatching(); } catch (err) { log.error({ err }, 'find a match round failed'); }
    timer = setTimeout(tick, _msToNextHour());
    timer.unref?.();
  };
  timer = setTimeout(tick, _msToNextHour());
  timer.unref?.();
  log.info({ next_in_min: Math.round(_msToNextHour() / 60000) }, 'find a match matcher scheduled');
}
function stopMatcher() {
  if (timer) clearTimeout(timer);
  timer = null;
}

// ----- What the pages read -----
function _matchRow(m) {
  return {
    id: m.id, status: m.status, date: m.date, startTime: m.start_time, courtId: m.court_id, courtName: m.court_name,
    createdAt: m.created_at, bookingId: m.booking_id,
    players: [
      { id: m.player1_id, name: m.p1_name, rating: m.rating1, waitedHours: m.waited1_hours, photo: m.p1_photo },
      { id: m.player2_id, name: m.p2_name, rating: m.rating2, waitedHours: m.waited2_hours, photo: m.p2_photo },
    ],
  };
}
const MATCH_SELECT = `SELECT m.*, c.name AS court_name, p1.name AS p1_name, p2.name AS p2_name,
  p1.photo_path AS p1_photo, p2.photo_path AS p2_photo
  FROM fam_matches m JOIN players p1 ON p1.id = m.player1_id JOIN players p2 ON p2.id = m.player2_id
  LEFT JOIN courts c ON c.id = m.court_id`;

/** Everything the player's page needs in one read. */
function playerStatus(playerId, now = new Date()) {
  const db = getDB();
  const cfg = config();
  const prefs = getPrefs(playerId);
  const search = activeSearch(playerId);
  const today = clubNow(now).date;
  const upcoming = db.prepare(`${MATCH_SELECT} WHERE m.status = 'booked' AND (m.player1_id = ? OR m.player2_id = ?) AND m.date >= ?
    ORDER BY m.date, m.start_time`).all(playerId, playerId, today).map(_matchRow);
  const last = db.prepare(`SELECT * FROM fam_searches WHERE player_id = ? ORDER BY id DESC LIMIT 1`).get(playerId) || null;
  const lastMatch = last && last.status === 'matched' && last.match_id
    ? upcoming.find((m) => m.id === last.match_id) || null : null;
  const rate = ratings();
  const me = rate.get(playerId)?.rating ?? null;
  const counts = { close: 0, wide: 0 };
  if (me != null) {
    for (const [id, r] of rate) {
      if (id === playerId || !r.onLadder) continue;
      const gap = Math.abs(r.rating - me);
      if (gap <= cfg.fam_close_band) counts.close++;
      if (gap <= cfg.fam_wide_band) counts.wide++;
    }
  }
  const courts = db.prepare('SELECT id, name FROM courts WHERE active = 1 ORDER BY sort_order, id').all();
  return {
    prefs, search, lastMatch, upcoming, rating: me, counts, courts,
    bands: { close: cfg.fam_close_band, wide: cfg.fam_wide_band },
  };
}

/** Everyone searching, longest wait first, with their answers. */
function listSearching(now = new Date()) {
  const rate = ratings();
  return getDB().prepare(`SELECT s.*, p.name, p.photo_path FROM fam_searches s JOIN players p ON p.id = s.player_id
    WHERE s.status = 'searching' ORDER BY s.started_at ASC`).all().map((s) => ({
    searchId: s.id, playerId: s.player_id, name: s.name, photo: s.photo_path,
    startedAt: s.started_at, endsAt: s.ends_at, waitedHours: Math.round((now - new Date(s.started_at)) / 360000) / 10,
    rating: rate.get(s.player_id)?.rating ?? null, prefs: getPrefs(s.player_id),
  }));
}

/** Booked matches, newest first, with a name search, a status filter and pages. */
function listMatches({ q = '', status = 'all', page = 1, perPage = 20 } = {}, now = new Date()) {
  const db = getDB();
  const today = clubNow(now).date;
  const where = [];
  const args = [];
  if (q.trim()) { where.push('(p1.name LIKE ? OR p2.name LIKE ?)'); args.push(`%${q.trim()}%`, `%${q.trim()}%`); }
  if (status === 'upcoming') { where.push(`m.status = 'booked' AND m.date >= ?`); args.push(today); } else if (status === 'played') { where.push(`m.status = 'booked' AND m.date < ?`); args.push(today); } else if (status === 'cancelled') where.push(`m.status = 'cancelled'`);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM fam_matches m JOIN players p1 ON p1.id = m.player1_id JOIN players p2 ON p2.id = m.player2_id ${w}`).get(...args).n;
  perPage = Math.min(100, Math.max(1, Number(perPage) || 20));
  page = Math.max(1, Number(page) || 1);
  const rows = db.prepare(`${MATCH_SELECT} ${w} ORDER BY m.date DESC, m.start_time DESC LIMIT ? OFFSET ?`)
    .all(...args, perPage, (page - 1) * perPage).map((m) => {
      const row = _matchRow(m);
      row.state = m.status === 'cancelled' ? 'cancelled' : (m.date < today ? 'played' : 'upcoming');
      return row;
    });
  return { total, page, perPage, rows };
}

/**
 * A booked match in the shape the app's match card reads, so the club side
 * opens it with the same card as every other match.
 */
function matchCard(id) {
  const m = getDB().prepare(`${MATCH_SELECT} WHERE m.id = ?`).get(id);
  if (!m) return null;
  const rate = ratings();
  const row = _matchRow(m);
  const { getHeadToHead } = require('../models/matchModel');
  return {
    id: m.id, type: 'ladder', format: 'singles',
    status: m.status === 'cancelled' ? 'cancelled' : 'scheduled',
    fam_status: m.status, booking_id: m.booking_id, created_at: m.created_at,
    players: row.players.map((p) => ({
      id: p.id, name: p.name, photo_path: p.photo, rating: rate.get(p.id)?.rating ?? p.rating,
      position: rate.get(p.id)?.position || null, waited_hours: p.waitedHours,
    })),
    scheduled_date: m.date, scheduled_time: m.start_time, court_name: m.court_name,
    head_to_head: getHeadToHead(m.player1_id, m.player2_id),
  };
}

/** Cancel a booked match and free its court. */
function cancelMatch(id, now = new Date()) {
  const db = getDB();
  const m = db.prepare(`SELECT * FROM fam_matches WHERE id = ? AND status = 'booked'`).get(id);
  if (!m) return false;
  if (m.booking_id) bookingModel.deleteBooking(m.booking_id);
  db.prepare(`UPDATE fam_matches SET status = 'cancelled', cancelled_at = ?, booking_id = NULL WHERE id = ?`).run(_iso(now), id);
  return true;
}

module.exports = {
  DEFAULTS, PRESETS, NOTICE_CHOICES, config, hoursForPresets,
  getPrefs, savePrefs, activeSearch, startSearch, cancelSearch,
  runMatching, findSlot, startMatcher, stopMatcher,
  playerStatus, listSearching, listMatches, matchCard, cancelMatch, ratings,
};
