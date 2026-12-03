// Focused tests for salesperson auth, role isolation, ownership-safe sync,
// session/PDF/accessory tracking, offline boundaries, and fresh-start reset.
// Run with: cd backend && npm test
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { applyCoreSchema, applyAuthSchema } from '../src/db/schema.js';
import { createApp } from '../src/app.js';
import { ensureAdminAccount, ensureSalespersonAccount } from '../src/auth/authService.js';
import { resetAnalyticsDatabase } from '../scripts/resetAnalyticsData.js';
import { createSessionTracker } from '../../frontend/src/tracking/sessionEngine.js';

const TZ = 'Asia/Kolkata';
const START_NOW = Date.parse('2026-11-24T06:00:00.000Z');
let clock = START_NOW;
const now = () => clock;

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applyCoreSchema(db);
  applyAuthSchema(db);
  return db;
}

// Lightweight expo-sqlite-compatible async adapter around node:sqlite for unit testing sessionEngine.
function createLocalAdapter() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE sessions (
      session_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL,
      country TEXT NOT NULL, subsidiary TEXT NOT NULL, started_at TEXT NOT NULL,
      ended_at TEXT, foreground_duration_ms INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1, synced_revision INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE usage_events (
      event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, event_type TEXT NOT NULL,
      feature TEXT NOT NULL, product_id TEXT, occurred_at TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0, details_json TEXT NOT NULL DEFAULT '{}',
      synced INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('device_id', 'device-test-1')").run();
  const api = {
    async execAsync(sql) { db.exec(sql); },
    async getFirstAsync(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
    async getAllAsync(sql, ...params) { return db.prepare(sql).all(...params); },
    async runAsync(sql, ...params) { return db.prepare(sql).run(...params); },
    async withExclusiveTransactionAsync(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = await fn(api);
        db.exec('COMMIT');
        return res;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    raw: db,
  };
  return api;
}

async function startServer(db) {
  const app = createApp({
    db,
    config: { port: 0, reportingTimezone: TZ, adminSessionTtlMs: 60 * 60 * 1000, demoAdminEnabled: true },
    now,
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

describe('salesperson authentication, roles, and ownership-safe sync', () => {
  let db; let server; let base;
  before(async () => {
    clock = START_NOW;
    db = freshDb();
    await ensureAdminAccount(db, {
      email: 'admin@sharp.demo', password: 'Admin@123', name: 'Demo Admin', country: 'India', isDemo: true, now,
    });
    await ensureSalespersonAccount(db, {
      userId: 'sp-in-001', name: 'Aarav Mehta', email: 'aarav.mehta@sharp.demo',
      password: 'Sales@123', country: 'India', subsidiary: 'Sharp India', isDemo: true,
    });
    await ensureSalespersonAccount(db, {
      userId: 'sp-uk-001', name: 'Hannah Reid', email: 'hannah.reid@sharp.demo',
      password: 'Sales@123', country: 'United Kingdom', subsidiary: 'Sharp UK', isDemo: true,
    });
    ({ server, base } = await startServer(db));
  });
  after(() => server.close());

  test('shared /auth/login routes salesperson with assigned country/subsidiary and records real last_login_at', async () => {
    const res = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aarav.mehta@sharp.demo', password: 'Sales@123' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.role, 'salesperson');
    assert.equal(body.data.account.user_id, 'sp-in-001');
    assert.equal(body.data.account.country, 'India');
    assert.equal(body.data.account.subsidiary, 'Sharp India');
    assert.ok(body.data.account.last_login_at);

    // Salesperson token must be rejected on admin analytics routes.
    const adminAttempt = await fetch(`${base}/admin/analytics/overview`, {
      headers: { Authorization: `Bearer ${body.data.token}` },
    });
    assert.equal(adminAttempt.status, 401);

    // Admin sees real last_login for sp-in-001 and Not available for sp-uk-001 (never logged in).
    const adminRes = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sharp.demo', password: 'Admin@123' }),
    });
    const adminToken = (await adminRes.json()).data.token;
    const spInDetail = await (await fetch(`${base}/admin/analytics/salespersons/sp-in-001`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(spInDetail.data.last_login.available, true);
    assert.ok(spInDetail.data.last_login.at);

    const spUkDetail = await (await fetch(`${base}/admin/analytics/salespersons/sp-uk-001`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(spUkDetail.data.last_login.available, false);
    assert.equal(spUkDetail.data.last_login.at, null);
  });

  test('disabled salesperson cannot sign in or use existing token', async () => {
    const loginRes = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'hannah.reid@sharp.demo', password: 'Sales@123' }),
    });
    const token = (await loginRes.json()).data.token;
    db.prepare("UPDATE users SET enabled = 0 WHERE user_id = 'sp-uk-001'").run();
    try {
      const meRes = await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(meRes.status, 403);
      const retryLogin = await fetch(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'hannah.reid@sharp.demo', password: 'Sales@123' }),
      });
      assert.equal(retryLogin.status, 401);
    } finally {
      db.prepare("UPDATE users SET enabled = 1 WHERE user_id = 'sp-uk-001'").run();
    }
  });

  test('sync rejects User B uploading User A sessions and rejects admin tokens', async () => {
    const tokenA = (await (await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aarav.mehta@sharp.demo', password: 'Sales@123' }),
    })).json()).data.token;
    const tokenB = (await (await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'hannah.reid@sharp.demo', password: 'Sales@123' }),
    })).json()).data.token;
    const adminToken = (await (await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sharp.demo', password: 'Admin@123' }),
    })).json()).data.token;

    const batchForA = {
      schema_version: 1,
      batch_id: 'batch-own-1',
      device_id: 'dev-1',
      created_at: '2026-11-24T05:00:00.000Z',
      sessions: [{
        session_id: 'sess-a-1', user_id: 'sp-in-001', device_id: 'dev-1',
        started_at: '2026-11-24T04:00:00.000Z', ended_at: null, foreground_duration_ms: 15_000, revision: 1,
      }],
      events: [],
    };

    // Unauthenticated rejected
    assert.equal((await fetch(`${base}/sync/batch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batchForA),
    })).status, 401);

    // Admin token rejected on salesperson sync
    assert.equal((await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify(batchForA),
    })).status, 401);

    // User B token rejected for User A's session
    assert.equal((await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify(batchForA),
    })).status, 403);

    // User A token succeeds
    assert.equal((await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify(batchForA),
    })).status, 200);
  });

  test('backend fresh-start reset clears analytics/sessions/batches while preserving accounts by default', () => {
    const result = resetAnalyticsDatabase(db, { includeAccounts: false });
    assert.equal(result.sessions >= 1, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM usage_events').get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sync_batches').get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM user_sessions').get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM admin_sessions').get().c, 0);
    // Accounts preserved, login timestamps cleared
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM admin_accounts').get().c, 1);
    assert.equal(db.prepare("SELECT last_login_at FROM users WHERE user_id = 'sp-in-001'").get().last_login_at, null);
  });
});

describe('user-scoped local tracking, idempotency, and PDF export retry protection', () => {
  test('User A and User B sessions & accessory selections stay isolated; logged-out state records nothing', async () => {
    let t = START_NOW;
    const localDb = createLocalAdapter();
    const tracker = createSessionTracker({ getDatabase: async () => localDb, uuid: randomUUID, now: () => t });

    // No active user (admin / logged out): must not create sessions
    assert.equal(await tracker.resume(), null);
    assert.equal(localDb.raw.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);

    // User A logs in, configures BP-51C, selects accessory twice (idempotent), exports PDF twice with same exportId
    tracker.setActiveUser({ user_id: 'sp-in-001', country: 'India', subsidiary: 'Sharp India' });
    await tracker.resume();
    await tracker.openConfiguration('BP-51C');
    await tracker.setAccessorySelected('BP-DE12', true, 'BP-51C');
    await tracker.setAccessorySelected('BP-DE12', true, 'BP-51C'); // duplicate: no extra event
    t += 10_000;
    await tracker.recordPdfExport('BP-51C', 'export-stable-1');
    await tracker.recordPdfExport('BP-51C', 'export-stable-1'); // retry: must not double-count
    await tracker.endSession();

    // User B logs in: gets own session, own accessory selection, User A's session remains owned by sp-in-001
    tracker.setActiveUser({ user_id: 'sp-uk-001', country: 'United Kingdom', subsidiary: 'Sharp UK' });
    await tracker.resume();
    assert.deepEqual(await tracker.getConfigurationSelection('BP-51C', 'sp-uk-001'), []);
    assert.deepEqual(await tracker.getConfigurationSelection('BP-51C', 'sp-in-001'), ['BP-DE12']);

    const sessions = localDb.raw.prepare('SELECT user_id, country, ended_at FROM sessions ORDER BY started_at').all();
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0].user_id, 'sp-in-001');
    assert.equal(sessions[0].country, 'India');
    assert.ok(sessions[0].ended_at);
    assert.equal(sessions[1].user_id, 'sp-uk-001');
    assert.equal(sessions[1].country, 'United Kingdom');

    const configEvents = localDb.raw.prepare("SELECT COUNT(*) AS c FROM usage_events WHERE event_type = 'configuration_changed'").get().c;
    const pdfEvents = localDb.raw.prepare("SELECT COUNT(*) AS c FROM usage_events WHERE event_type = 'pdf_exported'").get().c;
    assert.equal(configEvents, 1);
    assert.equal(pdfEvents, 1);
  });
});
