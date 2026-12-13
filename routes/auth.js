const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { getDB } = require('../database/db');
const { wrap, loginLimiter, signSession, setSessionCookie, clearSessionCookie, getSession, setSignInDoor, signInPath } = require('../middleware');
const { sendEmail, isConfigured: emailConfigured, emailChangedNoticeEmail } = require('../lib/email');
const log = require('../lib/log');

const router = express.Router();
const ADMIN_PASSWORD = process.env.SITE_PASSWORD;

// ===== HTML HELPERS =====

function serverEsc(str) {
  if (str == null) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// The sign-in chrome: a full-bleed court photo under a navy gradient, with a
// frosted panel on the right. The invite, reset and forgot-password pages
// render through the same shell, so they inherit it for free.
//
// `heading`/`sub` name the panel; `link` is the centred link under it, and
// `variant: 'login'` drops the panel heading and field labels on mobile
// (the design puts the form straight on the gradient there, where "Sign in"
// above a Sign in button is noise — the other pages keep theirs, since
// "Activate your account" is the only thing naming the task). Everything
// dropped visually stays in the accessibility tree.
//
// `door: 'staff'` is the staff side: the same page with its own headline and
// a small Staff tag above the panel heading. On a phone the login variant
// hides that heading, so the tag moves up above the headline there.
function authPage({ title, heading, sub, body, error, info, link, variant, door, top = '', after = '' }) {
  const isStaff = door === 'staff';
  const tag = '<span class="staff-tag">Staff</span>';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${title} · Play WSRC</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Barlow:wght@600;700;800&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #0f1533;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      overflow-x: hidden;
    }
    .shot { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 70%; }
    .veil { position: absolute; inset: 0; background: linear-gradient(120deg, rgba(15,21,51,.9) 0%, rgba(30,39,88,.6) 50%, rgba(15,21,51,.75) 100%); }

    .row {
      position: relative;
      width: min(1040px, 100% - 80px);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 60px;
    }
    .intro { display: flex; flex-direction: column; gap: 28px; max-width: 440px; }
    .crest { height: 88px; width: auto; align-self: flex-start; }
    .headline {
      font-family: 'Barlow', sans-serif;
      font-size: 52px;
      font-weight: 800;
      line-height: 1;
      letter-spacing: -.015em;
      color: #fff;
    }
    .blurb { font-size: 16px; line-height: 1.5; color: rgba(255,255,255,.78); }

    .panel {
      width: 400px;
      flex: none;
      background: rgba(255,255,255,.08);
      border: 1px solid rgba(255,255,255,.16);
      -webkit-backdrop-filter: blur(18px);
      backdrop-filter: blur(18px);
      border-radius: 18px;
      padding: 36px;
      display: flex;
      flex-direction: column;
      gap: 22px;
    }
    @supports not ((backdrop-filter: blur(18px)) or (-webkit-backdrop-filter: blur(18px))) {
      .panel { background: rgba(30,39,88,.55); }
    }
    .panel-head { display: flex; flex-direction: column; gap: 4px; }
    h1 { font-family: 'Barlow', sans-serif; font-size: 24px; font-weight: 700; color: #fff; }
    .panel-sub { font-size: 13.5px; color: rgba(255,255,255,.7); }

    form { display: flex; flex-direction: column; gap: 22px; }
    .fields { display: flex; flex-direction: column; gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; font-weight: 600; color: rgba(255,255,255,.88); }
    input[type=email], input[type=password], input[type=text] {
      width: 100%;
      height: 46px;
      padding: 0 14px;
      border: 1px solid rgba(255,255,255,.18);
      border-radius: 10px;
      font-family: inherit;
      font-size: 15px;
      font-weight: 400;
      background: rgba(255,255,255,.1);
      color: #fff;
      outline: none;
      transition: background 120ms ease, border-color 120ms ease;
    }
    input::placeholder { color: rgba(255,255,255,.5); }
    input:focus { border-color: #fff; background: rgba(255,255,255,.16); }
    button {
      height: 48px;
      border: none;
      border-radius: 10px;
      background: #fff;
      color: #1e2758;
      font-family: inherit;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      transition: background 120ms ease;
    }
    button:hover { background: #e9ecf7; }

    .foot-link { font-size: 13px; font-weight: 500; text-align: center; color: rgba(255,255,255,.8); text-decoration: none; transition: color 120ms ease; }
    .foot-link:hover { color: #fff; }
    .error { font-size: 13px; color: #ffb4a8; }
    .info { background: rgba(255,255,255,.14); color: #fff; border-radius: 10px; padding: 10px 14px; font-size: 13px; }
    .note { font-size: 13.5px; line-height: 1.5; color: rgba(255,255,255,.78); }

    /* Dropped from view, kept for screen readers. */
    .quiet {
      position: absolute;
      width: 1px; height: 1px;
      padding: 0; margin: -1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
      border: 0;
    }

    @media (max-width: 1140px) {
      .headline { font-size: 44px; }
    }

    @media (max-width: 899px) {
      body { align-items: stretch; }
      .shot { object-position: 62% 60%; }
      .veil { background: linear-gradient(180deg, rgba(15,21,51,.55) 0%, rgba(15,21,51,.82) 45%, rgba(15,21,51,.96) 100%); }
      .row {
        width: 100%;
        flex-direction: column;
        align-items: stretch;
        justify-content: flex-end;
        gap: 28px;
        padding: 28px 24px calc(28px + env(safe-area-inset-bottom));
      }
      .intro { gap: 16px; max-width: none; }
      .crest { height: 64px; }
      .headline { font-size: 34px; line-height: 1.02; }
      .blurb { display: none; }
      /* The form sits straight on the gradient — no panel. */
      .panel {
        width: 100%;
        background: none;
        border: none;
        -webkit-backdrop-filter: none;
        backdrop-filter: none;
        border-radius: 0;
        padding: 0;
        gap: 16px;
      }
      form { gap: 12px; }
      input[type=email], input[type=password], input[type=text] {
        height: 50px;
        padding: 0 16px;
        border-radius: 12px;
        font-size: 16px; /* keeps iOS from zooming on focus */
      }
      button { height: 52px; margin-top: 6px; border-radius: 12px; font-size: 16px; }
      .foot-link { font-size: 14px; padding: 8px 0; }
      .is-login .panel-head,
      .is-login .field > span { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    }
    /* The staff side's tag: club tan, white text. */
    .staff-tag { align-self: flex-start; display: inline-flex; font-size: 11px; font-weight: 700; letter-spacing: .1em; line-height: 1; text-transform: uppercase; color: #fff; background: #a38560; border-radius: 4px; padding: 5px 8px; }
    .panel-head .staff-tag { margin-bottom: 4px; }
    .intro .staff-tag { display: none; }
    @media (max-width: 899px) {
      .is-login .intro .staff-tag { display: inline-flex; margin-bottom: -6px; }
    }
    /* Staff sign-in additions (design_handoff_staff_accounts) */
    .sa-steps { display: flex; align-items: center; gap: 8px; }
    .sa-step { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600; line-height: 1; color: rgba(255,255,255,.5); white-space: nowrap; }
    .sa-step-n { flex: 0 0 20px; width: 20px; height: 20px; box-sizing: border-box; border-radius: 50%; box-shadow: inset 0 0 0 1.5px rgba(255,255,255,.35); display: inline-flex; align-items: center; justify-content: center; font-family: 'Barlow', sans-serif; font-size: 11px; font-weight: 700; line-height: 1; padding: 0; }
    .sa-step--on { color: #fff; }
    .sa-step--on .sa-step-n { background: #fff; box-shadow: none; color: #1e2758; }
    .sa-step--done .sa-step-n { background: rgba(255,255,255,.2); box-shadow: none; color: #fff; font-size: 10px; }
    .sa-step-line { flex: 1; height: 1px; background: rgba(255,255,255,.2); min-width: 12px; }
    input[type=text].sa-code { font-family: 'Barlow', sans-serif; font-size: 26px; font-weight: 700; letter-spacing: .4em; text-align: center; height: 56px; }
    input[type=text].sa-code::placeholder { letter-spacing: .4em; font-weight: 600; }
    input[type=text].sa-code--backup { letter-spacing: .15em; font-size: 22px; }
    .sa-qr-row { display: flex; gap: 18px; align-items: center; }
    .sa-qr { width: 132px; height: 132px; flex-shrink: 0; border-radius: 12px; background: #fff; padding: 8px; display: flex; align-items: center; justify-content: center; }
    .sa-qr img { width: 100%; height: 100%; display: block; }
    .sa-key-wrap { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .sa-key-label { font-size: 12px; font-weight: 600; color: rgba(255,255,255,.7); }
    .sa-key { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; letter-spacing: .06em; color: #fff; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); border-radius: 8px; padding: 8px 10px; word-break: break-all; line-height: 1.5; }
    button.sa-key-copy { align-self: flex-start; height: auto; margin: 0; font-size: 12.5px; font-weight: 600; color: #fff; background: none; border: 1px solid rgba(255,255,255,.3); border-radius: 8px; padding: 6px 10px; cursor: pointer; font-family: inherit; }
    button.sa-key-copy:hover { background: rgba(255,255,255,.1); }
    .sa-backup { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; padding: 14px 16px; border-radius: 12px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; letter-spacing: .08em; color: #fff; }
    .sa-backup-actions { display: flex; gap: 10px; }
    .sa-backup-actions .sa-key-copy { flex: 1; text-align: center; height: 40px; }
    .sa-check { display: flex; align-items: flex-start; gap: 10px; font-size: 13.5px; color: #fff; cursor: pointer; line-height: 1.4; }
    .sa-check input { width: 16px; height: 16px; margin-top: 2px; flex-shrink: 0; accent-color: #fff; }
    .sa-apps { font-size: 12.5px; color: rgba(255,255,255,.65); line-height: 1.5; }
    .sa-apps a { color: #fff; }
    button:disabled { opacity: .5; cursor: not-allowed; }
    @media (max-width: 899px) {
      .sa-qr-row { flex-direction: column; align-items: stretch; }
      .sa-qr { align-self: center; }
      input[type=text].sa-code { height: 56px; font-size: 26px; }
    }
  </style>
</head>
<body${variant === 'login' ? ' class="is-login"' : ''}>
  <img class="shot" src="/assets/court-racquets.jpg" alt="">
  <div class="veil"></div>
  <div class="row">
    <div class="intro">
      <img class="crest" src="/assets/WSRC_Logo_Grey%203.png" alt="WSRC">
      ${isStaff ? tag : ''}
      <h2 class="headline">${isStaff ? 'Club staff.' : 'Welcome Back.'}</h2>
      <p class="blurb">${isStaff ? 'Players, leagues, bookings and club settings, for the people who run WSRC.' : 'Court booking, leagues, ladder, and events for WSRC members.'}</p>
    </div>
    <div class="panel">
      ${top}
      <div class="panel-head">
        ${isStaff ? tag : ''}
        <h1>${heading || title}</h1>
        ${sub ? `<p class="panel-sub">${sub}</p>` : ''}
      </div>
      ${info  ? `<div class="info">${info}</div>` : ''}
      ${body}
      ${error ? `<div class="error">${error}</div>` : ''}
      ${link ? `<a class="foot-link" href="${link.href}">${link.text}</a>` : ''}
      ${after}
    </div>
  </div>
  <script>
    // The mobile layout drops the labels, so the placeholders carry the field
    // names there instead. Runs during parse, before first paint.
    if (window.matchMedia('(max-width: 899px)').matches) {
      document.querySelectorAll('input[data-mph]').forEach(function (i) { i.placeholder = i.dataset.mph; });
    }
  </script>
</body>
</html>`;
}

// data-mph is the placeholder the mobile layout swaps in, where the label is
// dropped. Field names, actions and autocomplete values are unchanged.
function loginFormBody(action = '/login') {
  return `<form method="POST" action="${action}">
    <div class="fields">
      <label class="field"><span>Email</span>
        <input type="email" name="email" placeholder="your@email.com" data-mph="Email" autocomplete="email">
      </label>
      <label class="field"><span>Password</span>
        <input type="password" name="password" placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;" data-mph="Password" autofocus autocomplete="current-password">
      </label>
    </div>
    <button type="submit">Sign in</button>
  </form>`;
}

function passwordFormBody(action, submitLabel) {
  return `<form method="POST" action="${action}">
    <div class="fields">
      <label class="field"><span>New password</span>
        <input type="password" name="password" placeholder="At least 8 characters" autofocus autocomplete="new-password">
      </label>
      <label class="field"><span>Confirm password</span>
        <input type="password" name="confirm" placeholder="Repeat password" autocomplete="new-password">
      </label>
    </div>
    <button type="submit">${submitLabel}</button>
  </form>`;
}

function inviteFormBody(token) {
  return passwordFormBody(`/invite/${serverEsc(token)}`, 'Activate account');
}

function resetFormBody(token) {
  return passwordFormBody(`/reset-password/${serverEsc(token)}`, 'Reset password');
}

// Every sign-in render shares one heading, subtitle and footer link.
function loginPage(extra = {}) {
  return authPage({
    title: 'Sign In',
    heading: 'Sign in',
    // No subtitle: the headline beside it already welcomes them back.
    body: loginFormBody(),
    link: { href: '/forgot-password', text: 'Forgot password?' },
    variant: 'login',
    ...extra,
  });
}

// The staff side's sign-in: the same form on the staff page. The admin
// account signs in here too, with a blank email and the club password.
function staffLoginPage(extra = {}) {
  return authPage({
    title: 'Staff Sign In',
    heading: 'Staff sign-in',
    sub: 'Use your staff account. It can share an email with your player account.',
    body: loginFormBody('/admin'),
    link: { href: '/admin/forgot-password', text: 'Forgot password?' },
    variant: 'login',
    door: 'staff',
    ...extra,
  });
}

// A page with a message instead of a form: expired links, and the
// forgot-password note. `door: 'staff'` renders it on the staff side, with
// its way back to the staff sign-in.
function messagePage(title, heading, message, link, { door } = {}) {
  const back = door === 'staff' ? { href: '/admin', text: 'Back to staff sign-in' } : { href: '/login', text: 'Back to login' };
  return authPage({
    title,
    heading,
    body: `<p class="note">${message}</p>`,
    link: link || back,
    door,
  });
}

// ===== LOGIN / LOGOUT =====

router.get('/login', (req, res) => {
  if (getSession(req)) return res.redirect('/');
  res.send(loginPage());
});

// Player accounts, plus the admin account. A staff account signs in only on
// the staff page (staffAuth.js), so an email here is only ever looked up
// among players, and the same email can belong to a staff account without
// either one getting in the other's way. Nothing on this page mentions staff.
//
// The admin account (a blank email and the club password) still works here
// as well as on the staff page, as it always has: staff sign in this way
// today, until each of them has an account of their own.
router.post('/login', loginLimiter, wrap(async (req, res) => {
  if (!req.body) return res.status(400).send(loginPage({ error: 'Bad request.' }));
  const { email, password } = req.body;
  if (!email || !String(email).trim()) {
    if (ADMIN_PASSWORD && password === ADMIN_PASSWORD) {
      setSessionCookie(res, { role: 'admin' });
      setSignInDoor(res, 'player');
      return res.redirect('/');
    }
    return res.status(401).send(loginPage({ error: 'Incorrect password.' }));
  }

  const db = getDB();
  const player = db.prepare('SELECT * FROM players WHERE LOWER(email) = LOWER(?)').get([String(email).trim()]);
  if (!player) {
    return res.status(401).send(loginPage({ error: 'Invalid email or password.' }));
  }
  const account = db.prepare('SELECT * FROM user_accounts WHERE player_id = ?').get(player.id);
  if (!account || !account.password_hash) {
    return res.status(401).send(loginPage({ error: 'Your account has not been activated yet. Check your email for an invite link, or contact your administrator.' }));
  }
  const match = await bcrypt.compare(password || '', account.password_hash);
  if (!match) {
    return res.status(401).send(loginPage({ error: 'Invalid email or password.' }));
  }

  setSessionCookie(res, { role: 'player', playerId: player.id });
  setSignInDoor(res, 'player');
  res.redirect('/');
}));

// Back to the page this person signs in on: staff to the staff page, players
// to the player page, the admin account to whichever one it used.
router.get('/logout', (req, res) => {
  const to = signInPath(req, getSession(req));
  clearSessionCookie(res);
  res.redirect(to);
});

// ===== MOBILE AUTH =====
// Returns a long-lived Bearer token for native mobile apps.
// Same credential check as /login but responds with JSON instead of a redirect.
router.post('/api/auth/token', loginLimiter, wrap(async (req, res) => {
  const { email, password } = req.body;
  const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

  if (!email || !email.trim()) {
    // Admin login (blank email)
    if (password !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Invalid credentials' });
    const token = signSession({ role: 'admin', csrf: crypto.randomBytes(16).toString('hex'), exp: Date.now() + THIRTY_DAYS });
    return res.json({ token, role: 'admin', playerId: null });
  }

  const db = getDB();
  const player = db.prepare('SELECT * FROM players WHERE LOWER(email) = LOWER(?)').get([email.trim()]);
  if (!player) return res.status(401).json({ error: 'Invalid email or password' });
  const account = db.prepare('SELECT * FROM user_accounts WHERE player_id = ?').get(player.id);
  if (!account || !account.password_hash) return res.status(401).json({ error: 'Account not yet activated' });
  const match = await bcrypt.compare(password || '', account.password_hash);
  if (!match) return res.status(401).json({ error: 'Invalid email or password' });

  const token = signSession({ role: 'player', playerId: player.id, csrf: crypto.randomBytes(16).toString('hex'), exp: Date.now() + THIRTY_DAYS });
  res.json({ token, role: 'player', playerId: player.id });
}));

// ===== INVITE (first-time account setup) =====

router.get('/invite/:token', (req, res) => {
  const db = getDB();
  const account = db.prepare('SELECT * FROM user_accounts WHERE invite_token = ?').get(req.params.token);
  if (!account || !account.invite_expires || new Date(account.invite_expires) < new Date()) {
    return res.send(messagePage('Invalid Link', 'Link expired', 'This invite link is invalid or has expired. Contact your administrator for a new one.'));
  }
  const player = db.prepare('SELECT name FROM players WHERE id = ?').get(account.player_id);
  res.send(authPage({
    title: 'Activate Your Account',
    heading: 'Activate your account',
    info: `Welcome, ${serverEsc(player?.name || '')}! Choose a password to activate your account.`,
    body: inviteFormBody(req.params.token),
  }));
});

router.post('/invite/:token', wrap(async (req, res) => {
  const db = getDB();
  const account = db.prepare('SELECT * FROM user_accounts WHERE invite_token = ?').get(req.params.token);
  if (!account || !account.invite_expires || new Date(account.invite_expires) < new Date()) {
    return res.send(messagePage('Invalid Link', 'Link expired', 'This invite link is invalid or has expired.'));
  }
  const { password, confirm } = req.body;
  if (!password || password.length < 8) {
    return res.send(authPage({ title: 'Activate Your Account', heading: 'Activate your account', error: 'Password must be at least 8 characters.', body: inviteFormBody(req.params.token) }));
  }
  if (password !== confirm) {
    return res.send(authPage({ title: 'Activate Your Account', heading: 'Activate your account', error: 'Passwords do not match.', body: inviteFormBody(req.params.token) }));
  }
  const hash = await bcrypt.hash(password, 12);
  db.prepare('UPDATE user_accounts SET password_hash = ?, invite_token = NULL, invite_expires = NULL WHERE player_id = ?').run(hash, account.player_id);
  setSessionCookie(res, { role: 'player', playerId: account.player_id });
  setSignInDoor(res, 'player');
  res.redirect('/');
}));

// ===== PASSWORD RESET =====

router.get('/reset-password/:token', (req, res) => {
  const db = getDB();
  const account = db.prepare('SELECT * FROM user_accounts WHERE reset_token = ?').get(req.params.token);
  if (!account || !account.reset_expires || new Date(account.reset_expires) < new Date()) {
    return res.send(messagePage('Invalid Link', 'Link expired', 'This password reset link is invalid or has expired. Contact your administrator for a new one.'));
  }
  res.send(authPage({ title: 'Reset Password', heading: 'Reset password', body: resetFormBody(req.params.token) }));
});

router.post('/reset-password/:token', wrap(async (req, res) => {
  const db = getDB();
  const account = db.prepare('SELECT * FROM user_accounts WHERE reset_token = ?').get(req.params.token);
  if (!account || !account.reset_expires || new Date(account.reset_expires) < new Date()) {
    return res.send(messagePage('Invalid Link', 'Link expired', 'This password reset link is invalid or has expired.'));
  }
  const { password, confirm } = req.body;
  if (!password || password.length < 8) {
    return res.send(authPage({ title: 'Reset Password', heading: 'Reset password', error: 'Password must be at least 8 characters.', body: resetFormBody(req.params.token) }));
  }
  if (password !== confirm) {
    return res.send(authPage({ title: 'Reset Password', heading: 'Reset password', error: 'Passwords do not match.', body: resetFormBody(req.params.token) }));
  }
  const hash = await bcrypt.hash(password, 12);
  db.prepare('UPDATE user_accounts SET password_hash = ?, reset_token = NULL, reset_expires = NULL WHERE player_id = ?').run(hash, account.player_id);
  setSessionCookie(res, { role: 'player', playerId: account.player_id });
  setSignInDoor(res, 'player');
  res.redirect('/');
}));

// ===== EMAIL CHANGE =====

// The link a member was sent at the address they asked to change to. Opening
// it is the confirmation: the new address becomes their sign-in, the old one
// is told, and any password reset link sent to the old one stops working.
router.get('/confirm-email/:token', wrap(async (req, res) => {
  const db = getDB();
  const expired = () => res.send(messagePage('Link Expired', 'Link expired',
    'This confirmation link has expired or was already used. Your sign-in email has not changed. To try again, open Settings and request a new link.'));
  const change = db.prepare('SELECT * FROM email_changes WHERE token = ?').get(req.params.token);
  if (!change || new Date(change.expires_at) < new Date()) return expired();
  const player = db.prepare('SELECT id, email FROM players WHERE id = ?').get(change.player_id);
  // Someone else may have taken the address since the link was sent.
  const taken = db.prepare('SELECT 1 FROM players WHERE LOWER(email) = LOWER(?) AND id != ?').get(change.new_email, change.player_id);
  if (!player || taken) {
    db.prepare('DELETE FROM email_changes WHERE player_id = ?').run(change.player_id);
    return expired();
  }
  db.transaction(() => {
    db.prepare('UPDATE players SET email = ? WHERE id = ?').run(change.new_email, player.id);
    db.prepare('UPDATE user_accounts SET reset_token = NULL, reset_expires = NULL WHERE player_id = ?').run(player.id);
    db.prepare('DELETE FROM email_changes WHERE player_id = ?').run(player.id);
  })();
  if (player.email && emailConfigured()) {
    const result = await sendEmail({ to: player.email, ...emailChangedNoticeEmail({ newEmail: change.new_email }) });
    if (!result.ok) log.warn({ playerId: player.id, error: result.error }, 'email change notice not sent');
  }
  res.send(messagePage('Email Confirmed', 'Email confirmed', `You now sign in with ${serverEsc(change.new_email)}.`,
    { href: '/', text: 'Open Play WSRC' }));
}));

router.get('/forgot-password', (req, res) => {
  res.send(messagePage('Forgot Password', 'Forgot password',
    'Contact your administrator to send you a password reset link.'));
});


module.exports = router;
module.exports.authPage = authPage;
module.exports.messagePage = messagePage;
module.exports.loginPage = loginPage;
module.exports.staffLoginPage = staffLoginPage;
module.exports.loginFormBody = loginFormBody;
module.exports.serverEsc = serverEsc;
