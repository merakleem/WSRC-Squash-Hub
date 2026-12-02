// Find a Match over HTTP: a member saves their answers and searches; the club
// side sees who is searching and what was booked, and can cancel.
// Run: node --test test/find-match-api.test.js
process.env.RESEND_API_KEY = '';
process.env.CLUB_TIMEZONE = 'America/Winnipeg';

const bcrypt = require('bcryptjs');
const { suite, scratchDb } = require('./lib/suite');
const { boot, client } = require('./lib/client');

suite('Find a Match routes', async ({ ok, t }) => {
  const app = boot(scratchDb(t, 'find-match-api'), ({ run }) => {
    run('INSERT INTO courts (name, sort_order) VALUES (?, ?)', ['Court 1', 0]);
    const hash = bcrypt.hashSync('pw123', 4);
    run('INSERT INTO players (name, email, is_member, club_locker_rating) VALUES (?, ?, 1, 3.5)', ['Ann', 'ann@x.invalid']);
    run('INSERT INTO players (name, email, is_member, club_locker_rating) VALUES (?, ?, 1, 3.6)', ['Ben', 'ben@x.invalid']);
    run('INSERT INTO players (name, email, is_member, club_locker_rating) VALUES (?, ?, 0, 3.6)', ['Nia', 'nia@x.invalid']);
    for (const pid of [1, 2, 3]) run('INSERT INTO user_accounts (player_id, password_hash) VALUES (?, ?)', [pid, hash]);
  });

  const ann = client(app);
  ok('Ann signs in', await ann.login('ann@x.invalid', 'pw123') === '302');
  let s = await ann.get('/api/find-match');
  ok('a new player has no answers and no search', s.prefs === null && s.search === null, JSON.stringify(s));
  ok('they can search only after setting up', await ann.status('POST', '/api/find-match/search') === '400');

  let r = await ann.send('PUT', '/api/find-match/prefs', { presets: [], range: 'close', noticeHours: 24 });
  ok('answers with no times are refused', r.status === 400);
  r = await ann.send('PUT', '/api/find-match/prefs', { presets: ['eve', 'wka'], range: 'close', noticeHours: 24, courts: [1] });
  ok('answers are saved', r.status === 200 && r.body.prefs.presets.length === 2 && r.body.prefs.hours.length === 30, JSON.stringify(r.body.prefs));
  r = await ann.send('PUT', '/api/find-match/prefs', { custom: true, hours: ['0-18', '0-19', '9-9', '0-3'], range: 'wide', noticeHours: 48 });
  ok('custom hours keep only real day-hours', r.status === 200 && r.body.prefs.custom && r.body.prefs.hours.length === 2, JSON.stringify(r.body.prefs));
  ok('the range count is there for the setup screen', typeof r.body.counts.close === 'number');

  r = await ann.send('POST', '/api/find-match/search');
  ok('pressing Find a match starts a search', r.status === 200 && r.body.search && r.body.search.status === 'searching');
  r = await ann.send('POST', '/api/find-match/search');
  ok('pressing it again keeps the one search', r.status === 200);

  const nia = client(app);
  await nia.login('nia@x.invalid', 'pw123');
  ok('a non-member cannot use it', await nia.getStatus('/api/find-match') === '403');
  ok('a player cannot read the club lists', await ann.getStatus('/api/find-match/admin/searching') === '403');

  const admin = client(app);
  ok('the admin signs in', await admin.login('', 'pw') === '302');
  const list = await admin.get('/api/find-match/admin/searching');
  ok('the admin sees Ann searching', Array.isArray(list) && list.length === 1 && list[0].name === 'Ann', JSON.stringify(list));
  const page = await admin.get('/api/find-match/admin/matches?status=upcoming&q=ann');
  ok('the matches list pages and filters', page.total === 0 && page.page === 1);
  ok('the admin can cancel a search', await admin.status('POST', `/api/find-match/admin/searches/${list[0].searchId}/cancel`) === '200');
  s = await ann.get('/api/find-match');
  ok('and Ann is no longer searching', s.search === null);

  await ann.send('POST', '/api/find-match/search');
  r = await ann.send('DELETE', '/api/find-match/search');
  ok('a player can cancel their own search', r.status === 200 && r.body.search === null);
});
