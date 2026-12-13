// A league's players as a CSV: name, phone, email, member status and member
// number. Everyone playing in a built league (both partners of a doubles
// pair), the signups of an announced one. Contact details, so it needs the
// Players and accounts permission, and it goes in the activity log.
// Run: node --test test/league-export.test.js
const bcrypt = require('bcryptjs');
const { suite, scratchDb } = require('./lib/suite');
const { boot, client } = require('./lib/client');
const { csvField } = require('../lib/csv');

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

suite('exporting a league\'s players', async ({ ok, t }) => {
  const app = boot(scratchDb(t, 'league-export'), (dbm) => {
    const P = (name, email, phone, member, num) => dbm.run('INSERT INTO players (name, email, phone, is_member, member_number) VALUES (?, ?, ?, ?, ?)', [name, email, phone, member, num]);
    P('Priya Nair', 'priya@x.invalid', '+1 204 555 0101', 1, '1068');
    P('Marcus Chen', 'marcus@x.invalid', null, 0, null);
    P('Zoe "Z" Martens', null, '204-555-0199', 1, '2001');
    P('=HYPERLINK("x")', 'evil@x.invalid', null, 0, null);
    P('Not Playing', 'np@x.invalid', null, 1, '9');
    P('Signup Sam', 'sam@x.invalid', null, 1, '77');
    dbm.run("INSERT INTO courts (name, sort_order) VALUES ('Court 1', 1)");
    dbm.run(`INSERT INTO settings (key,value) VALUES ('season_start_md','01-01')`);
    dbm.run("INSERT INTO staff_accounts (name, email, password_hash, status, permissions) VALUES ('Lee Staff', 'lee@x.invalid', ?, 'active', '[\"leagues\"]')", [bcrypt.hashSync('staffpass1', 4)]);
  });
  const admin = client(app);
  await admin.login('', process.env.SITE_PASSWORD);

  let r = await admin.send('POST', '/api/leagues', {
    name: 'Fall Doubles: 2026', startDate: day(-1), setup_type: 'doubles', numRounds: 1, blackoutDates: [],
    matchStartTime: '19:00', courtIds: [1], matchDuration: 45, matchBuffer: 15,
    divisions: [[{ playerIds: [1, 2], rank: 1 }, { playerIds: [3, 4], rank: 2 }]],
  });
  const leagueId = r.body;

  const res = await admin.agent.get(`/api/leagues/${leagueId}/players.csv`);
  ok('it downloads as a CSV file named after the league', res.status === 200 && /text\/csv/.test(res.headers['content-type'])
    && res.headers['content-disposition'] === 'attachment; filename="fall-doubles-2026-players.csv"', res.headers['content-disposition']);
  const text = res.text;
  ok('it opens in Excel as UTF-8', text.startsWith('\uFEFF'));
  const lines = text.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  ok('the header row is as asked', lines[0] === 'Name,Phone,Email,Member status,Member number', lines[0]);
  ok('one row per player, both partners of each pair, sorted by name', lines.length === 5
    && lines.slice(1).map((l) => l.split(',')[0]).join('|') === `"'=HYPERLINK(""x"")"|Marcus Chen|Priya Nair|"Zoe ""Z"" Martens"`, JSON.stringify(lines));
  ok('a member with every detail', lines.includes('Priya Nair,+1 204 555 0101,priya@x.invalid,Member,1068'), JSON.stringify(lines));
  ok('a non-member with gaps left blank', lines.includes('Marcus Chen,,marcus@x.invalid,Not a member,'));
  ok('quotes in a name are escaped', lines.includes('"Zoe ""Z"" Martens",204-555-0199,,Member,2001'));
  ok('a name that looks like a formula stays text', lines.some((l) => l.startsWith('"\'=HYPERLINK')));
  ok('someone not in the league is not in it', !text.includes('Not Playing'));

  console.log('\nAN ANNOUNCED LEAGUE');
  r = await admin.send('POST', '/api/leagues/upcoming', { name: 'Winter League', startDate: day(30) });
  await admin.send('POST', `/api/leagues/${r.body.id}/signups`, { playerId: 6 });
  const up = await admin.agent.get(`/api/leagues/${r.body.id}/players.csv`);
  ok('exports its signups', up.status === 200 && up.text.includes('Signup Sam,,sam@x.invalid,Member,77') && up.text.trimEnd().split('\r\n').length === 2, up.text);

  console.log('\nWHO MAY');
  ok('it is in the activity log', (await admin.get('/api/activity-log')).entries.some((e) => e.text === 'exported the players of Fall Doubles: 2026'));
  const staff = client(app);
  await staff.staffLogin('lee@x.invalid', 'staffpass1');
  ok('staff without Players and accounts cannot', (await staff.agent.get(`/api/leagues/${leagueId}/players.csv`)).status === 403);
  const nobody = client(app);
  ok('nor can someone signed out', (await nobody.agent.get(`/api/leagues/${leagueId}/players.csv`)).status === 302);
  ok('an unknown league is a 404', (await admin.agent.get('/api/leagues/99999/players.csv')).status === 404);

  console.log('\nTHE CSV FIELD');
  ok('plain text is untouched', csvField('Court 1') === 'Court 1');
  ok('a phone starting with + is left alone', csvField('+1 204') === '+1 204' && csvField('-5') === '-5');
  ok('formula starters are neutralised', csvField('@SUM(1)') === "'@SUM(1)" && csvField('+cmd') === "'+cmd");
  ok('blank for null', csvField(null) === '');
});
