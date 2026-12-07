import { scrypt, randomBytes, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { resolveRepo } from '../db/sqliteRepo.js';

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
  admin_id: row.user_id,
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

export function createAuthService(dbOrRepo, {
  sessionTtlMs, demoEnabled = false, now = () => Date.now(),
}) {
  const repo = resolveRepo(dbOrRepo);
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
      && Boolean(account.password_hash)
      && (account.is_demo !== 1 || demoEnabled);
  }

  function usableSalesperson(account) {
    return account && account.enabled === 1 && account.role === 'salesperson'
      && Boolean(account.password_hash)
      && (account.is_demo !== 1 || demoEnabled);
  }

  async function issueSession(account) {
    const token = randomBytes(32).toString('base64url');
    const issuedAt = new Date(now()).toISOString();
    const expiresAt = new Date(now() + sessionTtlMs).toISOString();
    const pruneBeforeIso = new Date(now() - 24 * 60 * 60 * 1000).toISOString();

    await repo.createAuthSession({
      token_hash: digest(token),
      user_id: account.user_id,
      role: account.role,
      created_at: issuedAt,
      expires_at: expiresAt,
      pruneBeforeIso,
    });

    if (account.role === 'admin') {
      const profile = publicAdmin({ ...account, last_login_at: issuedAt });
      return { token, expires_at: expiresAt, role: 'admin', admin: profile, account: profile };
    }
    const profile = publicSalesperson({ ...account, last_login_at: issuedAt });
    return { token, expires_at: expiresAt, role: 'salesperson', user: profile, account: profile };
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
    const account = await repo.getAccountByEmail(normalized, { role: 'admin' });
    let valid = false;
    if (account && account.password_hash) {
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
    const session = await issueSession(account);
    return { token: session.token, expires_at: session.expires_at, admin: session.admin };
  }

  // Shared login for Admin and Salesperson (used by POST /auth/login).
  async function loginAccount(email, password, ip) {
    if (typeof email !== 'string' || typeof password !== 'string'
      || !email.trim() || !password || email.length > 254 || password.length > 200) {
      throw new AuthError(400, 'validation_error', 'Enter your email and password.');
    }
    const normalized = email.trim();
    const key = failureKey(normalized, ip);
    checkRateLimit(key);

    const account = await repo.getAccountByEmail(normalized);
    if (account && account.password_hash) {
      const valid = await verifyPassword(password, account.password_hash);
      const allowed = account.role === 'admin' ? usableAdmin(account) : usableSalesperson(account);
      if (!valid || !allowed) {
        recordFailure(key);
        throw new AuthError(401, 'invalid_credentials', 'Invalid email or password.');
      }
      failures.delete(key);
      return issueSession(account);
    }

    dummyHash ??= await hashPassword(randomUUID());
    await verifyPassword(password, dummyHash);
    recordFailure(key);
    throw new AuthError(401, 'invalid_credentials', 'Invalid email or password.');
  }

  async function lookupSession(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
      throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    }
    const session = await repo.getAuthSessionWithAccount(digest(token));
    if (!session || session.revoked_at) throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    if (Date.parse(session.expires_at) <= now()) {
      throw new AuthError(401, 'session_expired', 'Your session expired. Sign in again.');
    }
    return session;
  }

  async function authenticate(token) {
    const session = await lookupSession(token);
    if (session.token_role !== 'admin') {
      throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    }
    if (!usableAdmin(session.account)) {
      throw new AuthError(403, 'forbidden', 'This account cannot access admin analytics.');
    }
    return { admin: publicAdmin(session.account), expires_at: session.expires_at };
  }

  async function authenticateUser(token) {
    const session = await lookupSession(token);
    if (session.token_role !== 'salesperson') {
      throw new AuthError(401, 'unauthenticated', 'Sign in to continue.');
    }
    if (!usableSalesperson(session.account)) {
      throw new AuthError(403, 'forbidden', 'This salesperson account is disabled or unavailable.');
    }
    return { user: publicSalesperson(session.account), expires_at: session.expires_at };
  }

  async function authenticateAny(token) {
    const session = await lookupSession(token);
    if (session.token_role === 'admin') {
      if (!usableAdmin(session.account)) {
        throw new AuthError(403, 'forbidden', 'This account cannot access admin analytics.');
      }
      const profile = publicAdmin(session.account);
      return { role: 'admin', account: profile, admin: profile, expires_at: session.expires_at };
    }
    if (!usableSalesperson(session.account)) {
      throw new AuthError(403, 'forbidden', 'This salesperson account is disabled or unavailable.');
    }
    const profile = publicSalesperson(session.account);
    return { role: 'salesperson', account: profile, user: profile, expires_at: session.expires_at };
  }

  async function logout(token) {
    if (typeof token !== 'string' || !token) return;
    const revokedAt = new Date(now()).toISOString();
    await repo.revokeAuthSession(digest(token), revokedAt);
  }

  return { login, loginAccount, authenticate, authenticateUser, authenticateAny, logout };
}

export function bearerToken(req) {
  const header = req.get('Authorization') ?? '';
  const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header);
  return match ? match[1] : null;
}

// Idempotent creation of an admin account. Used by scripts/setupDemoAdmin.js and Lambda cold-start seeding.
export async function ensureAdminAccount(dbOrRepo, {
  email, password, name, country, isDemo, now = () => Date.now(),
}) {
  const repo = resolveRepo(dbOrRepo);
  const existing = await repo.getAccountByEmail(email);
  if (existing) return { created: false, admin_id: existing.user_id };
  const adminId = `admin-${randomUUID()}`;
  const passwordHash = await hashPassword(password);
  const res = await repo.putAccountIfAbsent({
    user_id: adminId,
    role: 'admin',
    email,
    name,
    country,
    subsidiary: '',
    password_hash: passwordHash,
    is_demo: isDemo ? 1 : 0,
    enabled: 1,
    created_at: new Date(now()).toISOString(),
  });
  return { created: res.created, admin_id: res.user_id };
}

// Idempotent creation of a salesperson account. Used by scripts/setupDemoSalespersons.js and Lambda cold-start seeding.
export async function ensureSalespersonAccount(dbOrRepo, {
  userId, email, password, name, country, subsidiary, isDemo = false, now = () => Date.now(),
}) {
  const repo = resolveRepo(dbOrRepo);
  const existingById = await repo.getAccountById(userId);
  if (existingById) return { created: false, user_id: existingById.user_id };
  if (email) {
    const existingByEmail = await repo.getAccountByEmail(email);
    if (existingByEmail) return { created: false, user_id: existingByEmail.user_id };
  }
  const passwordHash = await hashPassword(password);
  const res = await repo.putAccountIfAbsent({
    user_id: userId,
    role: 'salesperson',
    email,
    name,
    country,
    subsidiary,
    password_hash: passwordHash,
    is_demo: isDemo ? 1 : 0,
    enabled: 1,
    created_at: new Date(now()).toISOString(),
  });
  return { created: res.created, user_id: res.user_id };
}
