const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const SESSION_SECRET = process.env.SESSION_SECRET;
const COOKIE_NAME = 'wsrc_session';
const SECURE_FLAG = process.env.NODE_ENV === 'production' ? '; Secure' : '';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ===== ERROR WRAPPER =====

// A rejected handler goes to the app's error handler (app.js), which answers
// a 4xx with its message and a 5xx with a generic one after logging and
// reporting it with the request's id and who was signed in.
function wrap(fn) {
  return (req, res, next) => fn(req, res, next).catch(next);
}

// ===== SESSION TOKENS =====

function signSession(payload, ttlMs = SESSION_TTL_MS) {
  const withExp = { ...payload, exp: Date.now() + ttlMs };
  const data = Buffer.from(JSON.stringify(withExp)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('hex');
  return `${data}.${sig}`;
}

function verifySession(token) {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot === -1) return null;
  const data = token.slice(0, dot);
  const sig  = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('hex');
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch { return null; }
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const [k, ...v] = part.trim().split('=');
    if (k) out[k.trim()] = decodeURIComponent(v.join('='));
  });
  return out;
}

function getSession(req) {
  // Mobile clients send Authorization: Bearer <token> instead of a cookie
  const auth = req.headers.authorization;
  const session = auth && auth.startsWith('Bearer ')
    ? verifySession(auth.slice(7))
    : verifySession(parseCookies(req)[COOKIE_NAME]);
  return session?.role === 'staff' ? _withStaff(session) : session;
}

// A staff session is only as good as the account behind it, read fresh on
// every request: a disabled account, a changed password or "sign out of all
// devices" (each raises session_version) ends it at once, and permission
// changes apply on the next request.
function _withStaff(session) {
  const row = require('./database/db').getDB()
    .prepare('SELECT id, name, email, status, permissions, session_version FROM staff_accounts WHERE id = ?').get(session.staffId);
  if (!row || row.status !== 'active' || row.session_version !== session.sv) return null;
  const { parsePermissions } = require('./lib/staff');
  return { ...session, staff: { id: row.id, name: row.name, email: row.email, permissions: parsePermissions(row) } };
}

// ===== A SIGN-IN WAITING ON ITS SECOND STEP =====
// After a staff member's password, before their authenticator code: a short
// signed cookie of its own, never a session.
const PENDING_COOKIE = 'wsrc_pending';
const PENDING_TTL_MS = 10 * 60 * 1000;

function setPendingSignIn(res, payload) {
  res.append('Set-Cookie', `${PENDING_COOKIE}=${signSession(payload, PENDING_TTL_MS)}; Path=/; HttpOnly; SameSite=Lax${SECURE_FLAG}; Max-Age=${PENDING_TTL_MS / 1000}`);
}

function getPendingSignIn(req) {
  return verifySession(parseCookies(req)[PENDING_COOKIE]);
}

function clearPendingSignIn(res) {
  res.append('Set-Cookie', `${PENDING_COOKIE}=; Path=/; HttpOnly; SameSite=Lax${SECURE_FLAG}; Max-Age=0`);
}

function setSessionCookie(res, payload) {
  const csrf = crypto.randomBytes(16).toString('hex');
  const token = signSession({ ...payload, csrf });
  res.append('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax${SECURE_FLAG}`);
}

function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${SECURE_FLAG}; Max-Age=0`);
}

// ===== WHICH SIGN-IN PAGE =====
// Players sign in at /login and staff at /admin; the admin account can use
// either. A signed-out request has no session to say which page it belongs
// on, so a staff or admin sign-in leaves this note behind. It holds no
// identity, only which door to send this browser back to after signing out
// or when a session runs out.
const DOOR_COOKIE = 'wsrc_door';
const DOOR_TTL_S = 365 * 24 * 60 * 60;
const STAFF_LOGIN = '/admin';

/** Remember the staff door for this browser, or forget it on a player sign-in. */
function setSignInDoor(res, door) {
  res.append('Set-Cookie', door === 'staff'
    ? `${DOOR_COOKIE}=staff; Path=/; HttpOnly; SameSite=Lax${SECURE_FLAG}; Max-Age=${DOOR_TTL_S}`
    : `${DOOR_COOKIE}=; Path=/; HttpOnly; SameSite=Lax${SECURE_FLAG}; Max-Age=0`);
}

/**
 * The sign-in page for this browser. Staff always use the staff page and
 * players the player page; the admin account goes back to whichever one it
 * signed in on, which is also all a signed-out browser has to go on.
 */
function signInPath(req, session = null) {
  if (session?.role === 'staff' || session?.viewingAsStaff) return STAFF_LOGIN;
  if (session?.role === 'player' && !session.viewingAs) return '/login';
  return parseCookies(req)[DOOR_COOKIE] === 'staff' ? STAFF_LOGIN : '/login';
}

// ===== AUTH MIDDLEWARE =====

function requireAuth(req, res, next) {
  const session = getSession(req);
  if (!session) {
    // API routes return JSON 401; page routes redirect to login
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Unauthorized' });
    return res.redirect(signInPath(req));
  }
  req.session = session;
  next();
}

// The admin account only: managing staff, and anything no permission covers.
function requireAdmin(req, res, next) {
  if (req.session?.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  next();
}

/** True for the admin account, and for a staff member with `perm`. */
function hasPerm(session, perm) {
  if (session?.role === 'admin') return true;
  return session?.role === 'staff' && !!session.staff?.permissions.includes(perm);
}

/** The admin account and staff, whatever their permissions: the club side. */
function isClubSide(session) {
  return session?.role === 'admin' || session?.role === 'staff';
}

// The admin account, or a staff member with the permission (any of them,
// when given several). Every admin-side write goes through one of these.
function requirePerm(...perms) {
  return (req, res, next) => {
    if (perms.some((p) => hasPerm(req.session, p))) return next();
    return res.status(403).json({ error: "You don't have permission to do that." });
  };
}

// Court booking is a members-only feature. Admins pass; a player passes only
// if their row says is_member. Checked here on the server — the hidden nav
// item in the client is cosmetic, this is the boundary. The flag is read
// fresh per request, so revoking membership takes effect immediately.
function requireMember(req, res, next) {
  if (isClubSide(req.session)) return next();
  const playerId = req.session?.playerId;
  if (playerId) {
    const row = require('./database/db').getDB()
      .prepare('SELECT is_member FROM players WHERE id = ?').get(playerId);
    if (row?.is_member) return next();
  }
  return res.status(403).json({ error: 'Court booking is available to club members.' });
}

function requireAdminPage(req, res, next) {
  const session = getSession(req);
  if (!session) return res.redirect(signInPath(req));
  if (session.role !== 'admin') return res.redirect('/');
  req.session = session;
  next();
}

function requireCsrf(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  // Bearer token auth is not vulnerable to CSRF — skip the check
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) return next();
  const token = req.headers['x-csrf-token'];
  if (!token || !req.session?.csrf || token !== req.session.csrf) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
  }
  next();
}

// ===== RATE LIMITERS =====

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
});

const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});

module.exports = {
  parseCookies,
  wrap,
  signSession,
  getSession,
  setSessionCookie,
  clearSessionCookie,
  setSignInDoor,
  signInPath,
  STAFF_LOGIN,
  requireAuth,
  requireAdmin,
  requirePerm,
  hasPerm,
  isClubSide,
  setPendingSignIn,
  getPendingSignIn,
  clearPendingSignIn,
  requireMember,
  requireAdminPage,
  requireCsrf,
  loginLimiter,
  emailLimiter,
};
