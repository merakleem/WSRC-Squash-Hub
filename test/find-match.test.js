// Find a Match: the hourly matcher pairs searching players by the agreed rules
// and books them a court; searches that run out end with an email.
// Run: node --test test/find-match.test.js
process.env.RESEND_API_KEY = 'test-key';
process.env.APP_URL = 'https://play.example';
process.env.CLUB_TIMEZONE = 'America/Winnipeg';
delete process.env.EMAIL_REDIRECT_TO;

const { suite, scratchDb } = require('./lib/suite');
const { boot } = require('./lib/client');

const sent = [];
global.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  for (const m of Array.isArray(body) ? body : [body]) sent.push(m);
  return { ok: true, json: async () => ({}) };
};

// Monday 6 October 2031, noon at the club (Winnipeg is UTC-5 in October).
const MON_NOON = new Date('2031-10-06T17:00:00Z');
const hoursLater = (h) => new Date(MON_NOON.getTime() + h * 3600000);

suite('the matcher pairs players by the agreed rules', async ({ ok, t }) => {
  boot(scratchDb(t, 'find-match'), ({ run }) => {
    for (const [i, name] of ['Court 1', 'Court 2'].entries()) run('INSERT INTO courts (name, sort_order) VALUES (?, ?)', [name, i]);
    // Club Locker 3.5 seeds at 1000 and each 0.1 is 16 points.
    for (const [name, cl] of [['Ann', 3.5], ['Ben', 3.8], ['Cal', 4.6], ['Dee', 3.6], ['Eve', 3.55]]) {
      run('INSERT INTO players (name, email, is_member, club_locker_rating) VALUES (?, ?, 1, ?)', [name, `${name.toLowerCase()}@x.invalid`, cl]);
    }
  });
  const fam = require('../services/findMatchService');
  const { getDB } = require('../database/db');
  const db = getDB();
  const id = (name) => db.prepare('SELECT id FROM players WHERE name = ?').get(name).id;
  const reset = () => {
    db.exec('DELETE FROM fam_searches; DELETE FROM fam_matches; DELETE FROM bookings; DELETE FROM fam_prefs;');
    sent.length = 0;
  };
  const prefs = (name, over = {}) => fam.savePrefs(id(name), { presets: ['eve'], range: 'close', noticeHours: 24, ...over });

  // ---- A pair that fits is booked at the earliest shared hour after notice ----
  reset();
  prefs('Ann'); prefs('Ben');
  fam.startSearch(id('Ann'), MON_NOON);
  fam.startSearch(id('Ben'), hoursLater(1));
  let r = await fam.runMatching({ now: hoursLater(2) });
  ok('two close players with shared evenings are matched', r.matched.length === 1, JSON.stringify(r));
  const m = r.matched[0];
  ok('booked on Tuesday at 5 pm, the first evening hour past 24 hours notice', m && m.date === '2031-10-07' && m.startTime === '17:00', JSON.stringify(m));
  const booking = db.prepare('SELECT * FROM bookings').get();
  ok('a one-hour court booking holds both players', booking && booking.duration_minutes === 60
    && db.prepare('SELECT COUNT(*) AS n FROM booking_players WHERE booking_id = ?').get(booking.id).n === 2);
  ok('both searches end as matched', db.prepare(`SELECT COUNT(*) AS n FROM fam_searches WHERE status = 'matched'`).get().n === 2);
  ok('both players are emailed', sent.length === 2 && sent.every((e) => /Match found/.test(e.subject)), JSON.stringify(sent.map((e) => e.subject)));

  // ---- Ranges must include each other ----
  reset();
  prefs('Ann'); prefs('Cal');
  fam.startSearch(id('Ann'), MON_NOON); fam.startSearch(id('Cal'), MON_NOON);
  r = await fam.runMatching({ now: hoursLater(1) });
  ok('a 176-point gap is too far for Close range', r.matched.length === 0);
  prefs('Ann', { range: 'wide' });
  r = await fam.runMatching({ now: hoursLater(2) });
  ok('one player on Wider is not enough: both ranges must include the other', r.matched.length === 0);
  prefs('Cal', { range: 'wide' });
  r = await fam.runMatching({ now: hoursLater(3) });
  ok('both on Wider are matched', r.matched.length === 1);

  // ---- A shared free hour is required ----
  reset();
  prefs('Ann', { presets: ['early'] }); prefs('Ben', { presets: ['eve'] });
  fam.startSearch(id('Ann'), MON_NOON); fam.startSearch(id('Ben'), MON_NOON);
  r = await fam.runMatching({ now: hoursLater(1) });
  ok('no shared hour, no match', r.matched.length === 0);

  // ---- Longest wait first, then the longest-waiting opponent ----
  reset();
  prefs('Ann'); prefs('Ben'); prefs('Dee'); prefs('Eve');
  fam.startSearch(id('Eve'), hoursLater(3));
  fam.startSearch(id('Dee'), hoursLater(1));
  fam.startSearch(id('Ann'), MON_NOON);
  fam.startSearch(id('Ben'), hoursLater(2));
  r = await fam.runMatching({ now: hoursLater(4) });
  const pairs = r.matched.map((x) => x.players.slice().sort((a, b) => a - b).join('-'));
  ok('Ann, waiting longest, gets Dee, the longest-waiting player who fits', pairs.includes([id('Ann'), id('Dee')].sort((a, b) => a - b).join('-')), JSON.stringify(pairs));
  ok('then Ben and Eve are paired', pairs.includes([id('Ben'), id('Eve')].sort((a, b) => a - b).join('-')), JSON.stringify(pairs));

  // ---- A full court hour moves the match to the next free one ----
  reset();
  prefs('Ann'); prefs('Ben');
  for (const c of [1, 2]) db.prepare(`INSERT INTO bookings (court_id, date, start_time, duration_minutes, name) VALUES (?, '2031-10-07', '17:00', 60, 'League')`).run(c);
  fam.startSearch(id('Ann'), MON_NOON); fam.startSearch(id('Ben'), MON_NOON);
  r = await fam.runMatching({ now: hoursLater(1) });
  ok('both courts taken at 5 pm, so it books 6 pm', r.matched[0]?.startTime === '18:00', JSON.stringify(r.matched));

  // ---- No rematch rule: the same two can play again straight away ----
  fam.startSearch(id('Ann'), hoursLater(2)); fam.startSearch(id('Ben'), hoursLater(2));
  r = await fam.runMatching({ now: hoursLater(3) });
  ok('a rematch is booked when no one else fits', r.matched.length === 1);
  ok('and it does not clash with their first match', r.matched[0]?.startTime !== '18:00' || r.matched[0]?.date !== '2031-10-07', JSON.stringify(r.matched));

  // ---- Searches end after their length with a no-match email ----
  reset();
  prefs('Cal');
  fam.startSearch(id('Cal'), MON_NOON);
  r = await fam.runMatching({ now: hoursLater(24 * 7 + 1) });
  ok('a search with no match ends after 7 days', r.expired.includes(id('Cal'))
    && db.prepare(`SELECT status FROM fam_searches WHERE player_id = ?`).get(id('Cal')).status === 'expired');
  ok('and the player is told', sent.some((e) => e.subject === 'No match this time'));

  // ---- Cancelling a match frees its court ----
  reset();
  prefs('Ann'); prefs('Ben');
  fam.startSearch(id('Ann'), MON_NOON); fam.startSearch(id('Ben'), MON_NOON);
  r = await fam.runMatching({ now: hoursLater(1), notify: false });
  ok('cancelling a booked match removes its booking', fam.cancelMatch(r.matched[0].id)
    && db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n === 0);
});
