import { scrypt, randomBytes, timingSafeEqual, createHash, randomUUID } from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

function scryptAsync(password, salt, params) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, { ...params, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error); else resolve(key);
    });
  });
}

export class AuthError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

// Format: scrypt$N$r$p$saltBase64$hashBase64
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Password must contain at least 8 characters.');
  }
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isSafeInteger)) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (expected.length !== KEY_LENGTH) return false;
  const actual = await scryptAsync(password, salt, { N, r, p });
  return timingSafeEqual(actual, expected);
}

const digest = (token) => createHash('sha256').update(token).digest('hex');

const publicAdmin = (row) => ({
  admin_id: row.admin_id,
  email: row.email,
  name: row.name,
  role: row.role,
  country: row.country,
  is_demo: Boolean(row.is_demo),
  last_login_at: row.last_login_at ?? null,
});

const publicSalesperson = (row) => ({
  user_id: row.user_id,
  email: row.email,
  name: row.name,
  role: row.role,
  country: row.country,
  subsidiary: row.subsidiary,
  enabled: row.enabled === 1,
  is_demo: Boolean(row.is_demo),
  last_login_at: row.last_login_at ?? null,
});

export function createAuthService(db, {
  sessionTtlMs, demoEnabled = false, now = () => Date.now(),
}) {
  // Used to keep response timing similar when the email does not exist.
  let dummyHash;
  const failures = new Map();

  function failureKey(email, ip) {
    return `${String(ip ?? '')}|${email.toLowerCase()}`;
  }
  function checkRateLimit(key) {
    const entry = failures.get(key);
    if (!entry) return;
    if (now() - entry.firstAt > FAILURE_WINDOW_MS) { failures.delete(key); return; }
    if (entry.count >= MAX_FAILURES) {
      const retryAfterSeconds = Math.ceil((entry.firstAt + FAILURE_WINDOW_MS - now()) / 1000);
      throw new AuthError(429, 'too_many_attempts',
        'Too many sign-in attempts. Wait a few minutes and try again.', { retryAfterSeconds });
    }
  }
  function recordFailure(key) {
    if (failures.size > 5000) failures.clear();
    const entry = failures.get(key);
    if (!entry || now() - entry.firstAt > FAILURE_WINDOW_MS) failures.set(key, { count: 1, firstAt: now() });
    else entry.count += 1;
  }

  function usableAdmin(account) {
    return account && account.enabled === 1 && account.role === 'admin'
      && (account.is_demo !== 1 || demoEnabled);
  }

  function usableSalesperson(account) {
    return account && account.enabled === 1 && account.role === 'salesperson'
      && Boolean(account.password_hash)
      && (account.is_demo !== 1 || demoEnabled);
  }

  function issueAdminSession(account) {
    const token = randomBytes(32).toString('base64url');
    const issuedAt = new Date(now()).toISOString();
    const expiresAt = new Date(now() + sessionTtlMs).toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL')
        .run(new Date(now() - 24 * 60 * 60 * 1000).toISOString());
      db.prepare(`INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at)
        VALUES (?, ?, ?, ?)`).run(digest(token), account.admin_id, issuedAt, expiresAt);
      db.prepare('UPDATE admin_accounts SET last_login_at = ? WHERE admin_id = ?')
        .run(issuedAt, account.admin_id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return {
      token,
      expires_at: expiresAt,
      role: 'admin',
      admin: publicAdmin({ ...account, last_login_at: issuedAt }),
      account: publicAdmin({ ...account, last_login_at: issuedAt }),
    };
  }

  function issueSalespersonSession(account) {
    const token = randomBytes(32).toString('base64url');
    const issuedAt = new Date(now()).toISOString();
    const expiresAt = new Date(now() + sessionTtlMs).toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM user_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL')
        .run(new Date(now() - 24 * 60 * 60 * 1000).toISOString());
      db.prepare(`INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
        VALUES (?, ?, ?, ?)`).run(digest(token), account.user_id, issuedAt, expiresAt);
      // Recorded ONLY on real online authentication.
      db.prepare('UPDATE users SET last_login_at = ? WHERE user_id = ?')
        .run(issuedAt, account.user_id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const profile = publicSalesperson({ ...account, last_login_at: issuedAt });
    return {
      token,
      expires_at: expiresAt,
      role: 'salesperson',
      user: profile,
      account: profile,
    };
  }

  // Admin-only login (used by POST /admin/auth/login).
  async function login(email, password, ip) {
    if (typeof email !== 'string' || typeof password !== 'string'
      || !email.trim() || !password || email.length > 254 || password.length > 200) {
      throw new AuthError(400, 'validation_error', 'Enter your email and password.');
    }
    const normalized = email.trim();
    const key = failureKey(normalized, ip);
    checkRateLimit(key);
    const account = db.prepare('SELECT * FROM admin_accounts WHERE email = ?').get(normalized);
    let valid = false;
    if (account) {
      valid = await verifyPassword(password, account.password_hash);
    } else {
      dummyHash ??= await hashPassword(randomUUID());
      await verifyPassword(password, dummyHash);
    }
    if (!valid || !usableAdmin(account)) {
      recordFailure(key);
      throw new AuthError(401, 'invalid_credentials', 'Invalid email or password.');
    }
    failures.delete(key);
    const session = issueAdminSession(account);
    return { token: session.token, expires_at: session.expires_at, admin: session.admin };
  }

  // Shared login for Admin and Salesperson (used by POST /auth/login).
  // Role is always determined by the server-side account table.
  async function loginAccount(email, password, ip) {
    if (typeof email !== 'string' || typeof password !== 'string'
      || !email.trim() || !password || email.length > 254 || password.length > 200) {
      throw new AuthError(400, 'validation_error', 'Enter your email and password.');
    }
    const normalized = email.trim();
    const key = failureKey(normalized, ip);
    checkRateLimit(key);

    const admin = db.prepare('SELECT * FROM admin_accounts WHERE email = ?').get(normalized);
    if (admin) {
      const valid = await verifyPassword(password, admin.password_hash);
      if (!valid || !usableAdmin(admin)) {
        recordFailure(key);
        throw new AuthError(401, 'invalid_credentials', 'Invalid email or password.');
      }
      failures.delete(key);
      return issueAdminSession(admin);
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(normalized);
    if (user && user.password_hash) {
      const valid = await verifyPassword(password, user.password_hash);
      if (!valid || !usableSalesperson(user)) {
        recordFailure(key);
        throw new AuthError(401, 'invalid_credentials', 'Invalid email or password.');
      }
      failures.delete(key);
      return issueSalespersonSession(user);
    }

    dummyHash ??= await hashPassword(randomUUID());
    await verifyPassword(password, dummyHash);
    recordFailure(key);
    throw new AuthError(401, 'invalid_credentials', 'Invalid email or password.');
  }

  // Admin-only token verification (strictly protects /admin/* routes).
  function authenticate(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
      throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    }
    const row = db.prepare(`SELECT s.expires_at, s.revoked_at, a.*
      FROM admin_sessions s JOIN admin_accounts a ON a.admin_id = s.admin_id
      WHERE s.token_hash = ?`).get(digest(token));
    if (!row || row.revoked_at) throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    if (Date.parse(row.expires_at) <= now()) {
      throw new AuthError(401, 'session_expired', 'Your session expired. Sign in again.');
    }
    if (!usableAdmin(row)) {
      throw new AuthError(403, 'forbidden', 'This account cannot access admin analytics.');
    }
    return { admin: publicAdmin(row), expires_at: row.expires_at };
  }

  // Salesperson-only token verification (protects salesperson sync & profile).
  function authenticateUser(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
      throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    }
    const row = db.prepare(`SELECT s.expires_at, s.revoked_at, u.*
      FROM user_sessions s JOIN users u ON u.user_id = s.user_id
      WHERE s.token_hash = ?`).get(digest(token));
    if (!row || row.revoked_at) throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    if (Date.parse(row.expires_at) <= now()) {
      throw new AuthError(401, 'session_expired', 'Your session expired. Sign in again.');
    }
    if (!usableSalesperson(row)) {
      throw new AuthError(403, 'forbidden', 'This salesperson account is disabled or unavailable.');
    }
    return { user: publicSalesperson(row), expires_at: row.expires_at };
  }

  // Shared token verification for GET /auth/me.
  function authenticateAny(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
      throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    }
    const tokenHash = digest(token);
    const adminRow = db.prepare(`SELECT s.expires_at, s.revoked_at, a.*
      FROM admin_sessions s JOIN admin_accounts a ON a.admin_id = s.admin_id
      WHERE s.token_hash = ?`).get(tokenHash);
    if (adminRow) {
      if (adminRow.revoked_at) throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
      if (Date.parse(adminRow.expires_at) <= now()) {
        throw new AuthError(401, 'session_expired', 'Your session expired. Sign in again.');
      }
      if (!usableAdmin(adminRow)) {
        throw new AuthError(403, 'forbidden', 'This account cannot access admin analytics.');
      }
      const profile = publicAdmin(adminRow);
      return { role: 'admin', account: profile, admin: profile, expires_at: adminRow.expires_at };
    }

    const userRow = db.prepare(`SELECT s.expires_at, s.revoked_at, u.*
      FROM user_sessions s JOIN users u ON u.user_id = s.user_id
      WHERE s.token_hash = ?`).get(tokenHash);
    if (userRow) {
      if (userRow.revoked_at) throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
      if (Date.parse(userRow.expires_at) <= now()) {
        throw new AuthError(401, 'session_expired', 'Your session expired. Sign in again.');
      }
      if (!usableSalesperson(userRow)) {
        throw new AuthError(403, 'forbidden', 'This salesperson account is disabled or unavailable.');
      }
      const profile = publicSalesperson(userRow);
      return { role: 'salesperson', account: profile, user: profile, expires_at: userRow.expires_at };
    }

    throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
  }

  function logout(token) {
    if (typeof token !== 'string' || !token) return;
    const revokedAt = new Date(now()).toISOString();
    const tokenHash = digest(token);
    db.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .run(revokedAt, tokenHash);
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .run(revokedAt, tokenHash);
  }

  return { login, loginAccount, authenticate, authenticateUser, authenticateAny, logout };
}

export function bearerToken(req) {
  const header = req.get('Authorization') ?? '';
  const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header);
  return match ? match[1] : null;
}

// Idempotent creation of an admin account. Used by scripts/setupDemoAdmin.js.
export async function ensureAdminAccount(db, {
  email, password, name, country, isDemo, now = () => Date.now(),
}) {
  const existing = db.prepare('SELECT admin_id FROM admin_accounts WHERE email = ?').get(email);
  if (existing) return { created: false, admin_id: existing.admin_id };
  const adminId = `admin-${randomUUID()}`;
  const passwordHash = await hashPassword(password);
  const result = db.prepare(`INSERT INTO admin_accounts
    (admin_id, email, name, role, country, password_hash, is_demo, enabled, created_at)
    VALUES (?, ?, ?, 'admin', ?, ?, ?, 1, ?) ON CONFLICT(email) DO NOTHING`)
    .run(adminId, email, name, country, passwordHash, isDemo ? 1 : 0, new Date(now()).toISOString());
  if (result.changes === 0) {
    const row = db.prepare('SELECT admin_id FROM admin_accounts WHERE email = ?').get(email);
    return { created: false, admin_id: row.admin_id };
  }
  return { created: true, admin_id: adminId };
}

// Idempotent creation of a salesperson account. Used by scripts/setupDemoSalespersons.js.
export async function ensureSalespersonAccount(db, {
  userId, email, password, name, country, subsidiary, isDemo = false,
}) {
  const existingById = db.prepare('SELECT user_id FROM users WHERE user_id = ?').get(userId);
  if (existingById) return { created: false, user_id: existingById.user_id };
  const existingByEmail = db.prepare('SELECT user_id FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (existingByEmail) return { created: false, user_id: existingByEmail.user_id };

  const passwordHash = await hashPassword(password);
  const result = db.prepare(`INSERT INTO users
    (user_id, name, country, subsidiary, enabled, role, email, password_hash, is_demo)
    VALUES (?, ?, ?, ?, 1, 'salesperson', ?, ?, ?)
    ON CONFLICT(user_id) DO NOTHING`)
    .run(userId, name, country, subsidiary, email, passwordHash, isDemo ? 1 : 0);
  return { created: result.changes > 0, user_id: userId };
}
