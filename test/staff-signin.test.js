// The staff sign-in, kept apart from the players': staff sign in at /admin,
// players at /login, and each page looks up only its own accounts. So one
// email (and one password) can be both a player's and a staff member's. The
// admin account (a blank email and the club password) works on both pages.
// Signing out lands on the page this person signs in on.
//
// Its own file, and so its own process: the sign-in rate limit allows ten
// attempts per window, and staff-accounts.test.js uses most of its share.
// Run: node --test test/staff-signin.test.js
process.env.RESEND_API_KEY = 'test-key';
delete process.env.EMAIL_REDIRECT_TO;

const bcrypt = require('bcryptjs');
const { suite, scratchDb } = require('./lib/suite');
const { boot, client } = require('./lib/client');

const ADMIN_PW = process.env.SITE_PASSWORD;

const sent = [];
global.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  for (const m of Array.isArray(body) ? body : [body]) sent.push(m);
  return { ok: true, json: async () => ({}) };
};
const linkIn = (m) => new URL((m.text || m.html).match(/https?:\/\/[^\s"<]+/)[0]).pathname;

suite('staff sign-in, apart from players', async ({ ok, t }) => {
  const app = boot(scratchDb(t, 'staff-signin'), ({ run }) => {
    run("INSERT INTO players (name, email, is_member) VALUES ('Priya Nair', 'priya@x.invalid', 1)");
    run('INSERT INTO user_accounts (player_id, password_hash) VALUES (1, ?)', [bcrypt.hashSync('priyapass1', 4)]);
    run("INSERT INTO players (name, email, is_member) VALUES ('Marcus Chen', 'marcus@x.invalid', 1)");
  });
  const admin = client(app);
  ok('the admin account signs in on the staff page', await admin.login('', ADMIN_PW) === '302' && (await admin.me()).role === 'admin');
  const adminViaPlayerPage = client(app);
  const viaPlayer = await adminViaPlayerPage.agent.post('/login').type('form').send({ email: '', password: ADMIN_PW });
  ok('and on the player page, as it always has', viaPlayer.status === 302 && (await adminViaPlayerPage.me()).role === 'admin');

  console.log('\nONE EMAIL, TWO ACCOUNTS');
  let r = await admin.send('POST', '/api/staff', { name: 'Priya Nair', email: 'PRIYA@x.invalid', permissions: ['events'] });
  ok('a player\'s email can also be a staff account\'s', r.status === 200 && r.body.staff.status === 'invited', JSON.stringify(r.body));
  r = await admin.send('POST', '/api/staff', { name: 'Twin', email: 'priya@x.invalid' });
  ok('two staff accounts still cannot share one', r.status === 400 && r.body.error === 'A staff account already uses this email.');
  const invite = linkIn(sent.find((m) => [].concat(m.to)[0] === 'PRIYA@x.invalid'));
  const fromInvite = client(app);
  const post = await fromInvite.agent.post(invite).type('form').send({ name: 'Priya Nair', password: 'priyapass1', confirm: 'priyapass1' });
  ok('she sets the same password as her player account', post.status === 302 && (await fromInvite.me()).role === 'staff');

  const asStaff = client(app);
  ok('on the staff page, that email and password are her staff account', await asStaff.staffLogin('priya@x.invalid', 'priyapass1') === '302'
    && (await asStaff.me()).role === 'staff' && (await asStaff.me()).name === 'Priya Nair');
  const asPlayer = client(app);
  ok('on the player page, they are her player account', await asPlayer.login('priya@x.invalid', 'priyapass1') === '302'
    && (await asPlayer.me()).role === 'player' && (await asPlayer.me()).playerId === 1);

  console.log('\nEACH PAGE KNOWS ONLY ITS OWN');
  const playerOnly = await client(app).agent.post('/admin').type('form').send({ email: 'marcus@x.invalid', password: 'anything1' });
  ok('a player-only email does not open the staff page', playerOnly.status === 401 && playerOnly.text.includes('Invalid email or password.'));
  ok('and the error stays on the staff page', playerOnly.text.includes('action="/admin"') && playerOnly.text.includes('<span class="staff-tag">Staff</span>'));
  const wrongOnPlayer = await client(app).agent.post('/login').type('form').send({ email: '', password: 'nope' });
  ok('a wrong club password on the player page is refused', wrongOnPlayer.status === 401 && wrongOnPlayer.text.includes('Incorrect password.'));
  ok('without a word about staff', !/staff/i.test(wrongOnPlayer.text.replace(/<style>[\s\S]*?<\/style>/, '')));
  const wrongAdmin = await client(app).agent.post('/admin').type('form').send({ email: '', password: 'nope' });
  ok('a wrong club password on the staff page is refused', wrongAdmin.status === 401 && wrongAdmin.text.includes('Incorrect password.'));

  console.log('\nWHERE SIGNING OUT LANDS');
  ok('staff go back to the staff page', (await asStaff.agent.get('/logout')).headers.location === '/admin');
  ok('and this browser is sent there when signed out', (await asStaff.agent.get('/')).headers.location === '/admin');
  ok('players go back to the player page', (await asPlayer.agent.get('/logout')).headers.location === '/login');
  ok('and their browser is sent there', (await asPlayer.agent.get('/')).headers.location === '/login');
  ok('the admin account goes back to the staff page when it signed in there', (await admin.agent.get('/logout')).headers.location === '/admin');
  ok('and to the player page when it signed in there', (await adminViaPlayerPage.agent.get('/logout')).headers.location === '/login');
  ok('which is where that browser is sent next time', (await adminViaPlayerPage.agent.get('/')).headers.location === '/login');
  ok('a new browser starts at the player page', (await client(app).agent.get('/')).headers.location === '/login');
  await asStaff.login('priya@x.invalid', 'priyapass1');
  await asStaff.agent.get('/logout');
  ok('a player sign-in in the same browser switches it back', (await asStaff.agent.get('/')).headers.location === '/login');
});
