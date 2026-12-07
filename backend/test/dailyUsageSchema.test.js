import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applySchema } from '../src/db/schema.js';
import { createBatchSync } from '../src/sync/batchSync.js';
import { ensureSalespersonAccount, ensureAdminAccount } from '../src/auth/authService.js';

const TZ = 'Asia/Kolkata';

test('Simplified schema creates strictly 4 tables and rolls multi-session multi-day syncs into 1 row per user per day', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applySchema(db, { timezone: TZ });

  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all().map((r) => r.name);
  assert.deepEqual(tables, ['accounts', 'auth_sessions', 'daily_usage', 'sync_batches']);

  await ensureSalespersonAccount(db, {
    userId: 'sp-1',
    email: 'sp1@sharp.demo',
    password: 'Password123!',
    name: 'Aarav',
    country: 'India',
    subsidiary: 'Sharp India',
  });

  const saveBatch = createBatchSync(db, { timezone: TZ });

  // Day 1 (2026-12-03 IST): Session 1 syncs while open (rev 1, 30s) + 3D view + PDF
  await saveBatch({
    schema_version: 1,
    batch_id: 'b-day1-1',
    device_id: 'dev-1',
    created_at: '2026-12-03T06:00:30.000Z',
    sessions: [{
      session_id: 's1', user_id: 'sp-1', device_id: 'dev-1',
      started_at: '2026-12-03T06:00:00.000Z', ended_at: null,
      foreground_duration_ms: 30_000, revision: 1,
    }],
    events: [
      { event_id: 'e1', session_id: 's1', event_type: 'product_view', feature: 'product', product_id: 'BP-15C', occurred_at: '2026-12-03T06:00:05.000Z', duration_ms: 0, details: {} },
      { event_id: 'e2', session_id: 's1', event_type: 'feature_opened', feature: 'view_3d', product_id: 'BP-15C', occurred_at: '2026-12-03T06:00:10.000Z', duration_ms: 0, details: {} },
      { event_id: 'e3', session_id: 's1', event_type: 'feature_duration', feature: 'view_3d', product_id: 'BP-15C', occurred_at: '2026-12-03T06:00:25.000Z', duration_ms: 15_000, details: {} },
      { event_id: 'e4', session_id: 's1', event_type: 'pdf_exported', feature: 'pdf', product_id: 'BP-15C', occurred_at: '2026-12-03T06:00:28.000Z', duration_ms: 0, details: { export_id: 'pdf-1' } },
    ],
  }, { authenticatedUserId: 'sp-1' });

  // Day 1 (2026-12-03 IST): Session 1 closes (rev 2, 90s -> +60s delta, +0 sessions!) + Session 2 (40s)
  await saveBatch({
    schema_version: 1,
    batch_id: 'b-day1-2',
    device_id: 'dev-1',
    created_at: '2026-12-03T07:05:00.000Z',
    sessions: [
      {
        session_id: 's1', user_id: 'sp-1', device_id: 'dev-1',
        started_at: '2026-12-03T06:00:00.000Z', ended_at: '2026-12-03T06:02:00.000Z',
        foreground_duration_ms: 90_000, revision: 2,
      },
      {
        session_id: 's2', user_id: 'sp-1', device_id: 'dev-1',
        started_at: '2026-12-03T07:00:00.000Z', ended_at: '2026-12-03T07:01:00.000Z',
        foreground_duration_ms: 40_000, revision: 1,
      },
    ],
    events: [
      { event_id: 'e5', session_id: 's2', event_type: 'feature_opened', feature: 'ar', product_id: 'BP-15C', occurred_at: '2026-12-03T07:00:10.000Z', duration_ms: 0, details: {} },
      { event_id: 'e6', session_id: 's2', event_type: 'feature_duration', feature: 'ar', product_id: 'BP-15C', occurred_at: '2026-12-03T07:00:35.000Z', duration_ms: 25_000, details: {} },
    ],
  }, { authenticatedUserId: 'sp-1' });

  // Day 2 (2026-12-04 IST): Session 3 (50s)
  await saveBatch({
    schema_version: 1,
    batch_id: 'b-day2-1',
    device_id: 'dev-1',
    created_at: '2026-12-04T06:05:00.000Z',
    sessions: [{
      session_id: 's3', user_id: 'sp-1', device_id: 'dev-1',
      started_at: '2026-12-04T06:00:00.000Z', ended_at: '2026-12-04T06:01:00.000Z',
      foreground_duration_ms: 50_000, revision: 1,
    }],
    events: [],
  }, { authenticatedUserId: 'sp-1' });

  // Exactly 2 rows in daily_usage (1 for Dec 3, 1 for Dec 4)
  const rows = db.prepare('SELECT * FROM daily_usage ORDER BY date ASC').all();
  assert.equal(rows.length, 2);

  assert.equal(rows[0].date, '2026-12-03');
  assert.equal(rows[0].sessions_count, 2);
  assert.equal(rows[0].foreground_ms, 130_000); // 90s + 40s (no double-count of first 30s!)
  assert.equal(rows[0].view_3d_ms, 15_000);
  assert.equal(rows[0].view_3d_opens, 1);
  assert.equal(rows[0].ar_ms, 25_000);
  assert.equal(rows[0].ar_opens, 1);
  assert.equal(rows[0].pdf_exports, 1);
  assert.equal(rows[0].product_views, 1);

  assert.equal(rows[1].date, '2026-12-04');
  assert.equal(rows[1].sessions_count, 1);
  assert.equal(rows[1].foreground_ms, 50_000);
});

test('Legacy 7-table database migrates cleanly into the 4-table daily_usage schema with zero data loss', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL, subsidiary TEXT NOT NULL, enabled INTEGER DEFAULT 1, role TEXT DEFAULT 'salesperson', email TEXT, password_hash TEXT, is_demo INTEGER DEFAULT 0, last_login_at TEXT);
    CREATE TABLE admin_accounts (admin_id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, role TEXT DEFAULT 'admin', country TEXT NOT NULL, password_hash TEXT NOT NULL, is_demo INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1, created_at TEXT NOT NULL, last_login_at TEXT);
    CREATE TABLE user_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT);
    CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY, admin_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT);
    CREATE TABLE sessions (session_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL, country TEXT NOT NULL, subsidiary TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, foreground_duration_ms INTEGER NOT NULL, revision INTEGER NOT NULL, received_at TEXT NOT NULL);
    CREATE TABLE usage_events (event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, event_type TEXT NOT NULL, feature TEXT NOT NULL, product_id TEXT, occurred_at TEXT NOT NULL, duration_ms INTEGER NOT NULL, details_json TEXT NOT NULL, received_at TEXT NOT NULL);

    INSERT INTO users VALUES ('sp-legacy', 'Aarav', 'India', 'Sharp India', 1, 'salesperson', 'aarav@sharp.demo', 'hash', 1, NULL);
    INSERT INTO admin_accounts VALUES ('admin-legacy', 'admin@sharp.demo', 'Admin', 'admin', 'India', 'hash', 1, 1, '2026-12-01T00:00:00.000Z', NULL);
    INSERT INTO sessions VALUES ('s-old', 'sp-legacy', 'dev-1', 'India', 'Sharp India', '2026-12-02T06:00:00.000Z', '2026-12-02T06:05:00.000Z', 180000, 5, '2026-12-02T06:05:01.000Z');
    INSERT INTO usage_events VALUES ('ev-old', 's-old', 'feature_duration', 'view_3d', 'BP-15C', '2026-12-02T06:01:00.000Z', 45000, '{}', '2026-12-02T06:05:01.000Z');
  `);

  applySchema(db, { timezone: TZ });

  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all().map((r) => r.name);
  assert.deepEqual(tables, ['accounts', 'auth_sessions', 'daily_usage', 'sync_batches']);

  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM accounts').get().c, 2);
  const migrated = db.prepare("SELECT * FROM daily_usage WHERE user_id = 'sp-legacy' AND date = '2026-12-02'").get();
  assert.equal(migrated.sessions_count, 1);
  assert.equal(migrated.foreground_ms, 180_000);
  assert.equal(migrated.view_3d_ms, 45_000);

  // Calling ensureAdminAccount works on migrated DB
  const res = await ensureAdminAccount(db, { email: 'admin@sharp.demo', password: 'Password123!', name: 'Admin', country: 'India', isDemo: true });
  assert.equal(res.created, false);
});
