// Focused API/metric tests. Run with: cd backend && npm test
// Uses an in-memory SQLite database; never touches backend/data/analytics.db.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applySchema, applyEventToDayRecord } from '../src/db/schema.js';
import { createApp } from '../src/app.js';
import { ensureAdminAccount, ensureSalespersonAccount } from '../src/auth/authService.js';
import { resolvePeriod, buildBuckets, localDateKey } from '../src/analytics/periods.js';

const TZ = 'Asia/Kolkata';
// 2026-11-24 11:30 IST
const START_NOW = Date.parse('2026-11-24T06:00:00.000Z');
let clock = START_NOW;
const now = () => clock;

const ADMIN = { email: 'admin@sharp.demo', password: 'Admin@123' };

function config(overrides = {}) {
  return { port: 0, reportingTimezone: TZ, adminSessionTtlMs: 60 * 60 * 1000, demoAdminEnabled: true, ...overrides };
}

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applySchema(db, { timezone: TZ });
  return db;
}

const sessionUsers = new WeakMap();
function addUser(db, id, { name = id, country = 'India', subsidiary = 'Sharp India', role = 'salesperson', enabled = 1 } = {}) {
  db.prepare('INSERT INTO accounts (user_id, role, name, country, subsidiary, enabled) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, role, name, country, subsidiary, enabled);
}
function ensureDailyRow(db, userId, date, timestamp) {
  const user = db.prepare('SELECT country, subsidiary FROM accounts WHERE user_id = ?').get(userId);
  db.prepare(`INSERT INTO daily_usage (user_id, date, country, subsidiary, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, date) DO NOTHING`)
    .run(userId, date, user.country, user.subsidiary, timestamp);
  return db.prepare('SELECT * FROM daily_usage WHERE user_id = ? AND date = ?').get(userId, date);
}
function addSession(db, id, userId, startedAt, foregroundMs, endedAt = null) {
  if (!sessionUsers.has(db)) sessionUsers.set(db, new Map());
  sessionUsers.get(db).set(id, userId);
  const date = localDateKey(startedAt, TZ);
  const row = ensureDailyRow(db, userId, date, startedAt);
  const lastAct = !row.last_activity_at || startedAt > row.last_activity_at ? startedAt : row.last_activity_at;
  db.prepare(`UPDATE daily_usage SET sessions_count = sessions_count + 1,
    foreground_ms = foreground_ms + ?, last_activity_at = ?, updated_at = ?
    WHERE user_id = ? AND date = ?`)
    .run(foregroundMs, lastAct, startedAt, userId, date);
}
let eventCounter = 0;
function addEvent(db, sessionId, type, feature, productId, occurredAt, durationMs = 0, details = {}) {
  eventCounter += 1;
  const userId = sessionUsers.get(db)?.get(sessionId);
  const date = localDateKey(occurredAt, TZ);
  const row = ensureDailyRow(db, userId, date, occurredAt);
  const syncState = JSON.parse(row.sync_state_json || '{}');
  const day = {
    ...row,
    products: JSON.parse(row.products_json || '{}'),
    accessories: JSON.parse(row.accessories_json || '{}'),
    hotspots: JSON.parse(row.hotspots_json || '{}'),
    syncState: {
      sessions: syncState.sessions ?? {},
      eventIds: syncState.eventIds ?? [],
      exportIds: syncState.exportIds ?? [],
    },
  };
  applyEventToDayRecord(day, {
    event_id: `e-${eventCounter}`,
    session_id: sessionId,
    event_type: type,
    feature,
    product_id: productId,
    occurred_at: occurredAt,
    duration_ms: durationMs,
    details,
  });
  db.prepare(`UPDATE daily_usage SET
    view_3d_ms=?, view_3d_opens=?, config_ms=?, config_opens=?, config_changes=?, config_adds=?, config_removes=?,
    hotspot_ms=?, hotspot_opens=?, ar_ms=?, ar_opens=?, pdf_exports=?, product_views=?,
    products_json=?, accessories_json=?, hotspots_json=?, sync_state_json=?, last_activity_at=?, updated_at=?
    WHERE user_id=? AND date=?`).run(
    day.view_3d_ms, day.view_3d_opens, day.config_ms, day.config_opens, day.config_changes, day.config_adds, day.config_removes,
    day.hotspot_ms, day.hotspot_opens, day.ar_ms, day.ar_opens, day.pdf_exports, day.product_views,
    JSON.stringify(day.products), JSON.stringify(day.accessories), JSON.stringify(day.hotspots),
    JSON.stringify(day.syncState), day.last_activity_at, occurredAt, userId, date
  );
}

async function startServer(db, cfg = config()) {
  const app = createApp({ db, config: cfg, now });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

async function login(base, credentials = ADMIN) {
  const response = await fetch(`${base}/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
  });
  return { response, body: await response.json() };
}

function api(base, token) {
  return async (path) => {
    const response = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: response.status, body: await response.json() };
  };
}

describe('admin authentication and authorization', () => {
  let db; let server; let base;
  before(async () => {
    clock = START_NOW;
    db = freshDb();
    await ensureAdminAccount(db, { ...ADMIN, name: 'Demo Admin', country: 'India', isDemo: true, now });
    ({ server, base } = await startServer(db));
  });
  after(() => server.close());

  test('analytics routes reject requests without a valid admin token', async () => {
    const paths = ['/admin/analytics/overview', '/admin/analytics/trend', '/admin/analytics/breakdown',
      '/admin/analytics/salespersons', '/admin/analytics/salespersons/x', '/admin/analytics/products',
      '/admin/analytics/filters'];
    for (const path of paths) {
      assert.equal((await api(base)(path)).status, 401, path);
      assert.equal((await api(base, 'not-a-real-token-0123456789')(path)).status, 401, path);
    }
  });

  test('wrong password and unknown email return the same generic error', async () => {
    const wrong = await login(base, { email: ADMIN.email, password: 'nope-nope' });
    const unknown = await login(base, { email: 'someone@sharp.demo', password: 'Admin@123' });
    assert.equal(wrong.response.status, 401);
    assert.equal(unknown.response.status, 401);
    assert.equal(wrong.body.error, unknown.body.error);
    assert.equal(wrong.body.data, undefined);
  });

  test('a client-supplied role is ignored; server-side role is enforced', async () => {
    const { body } = await login(base, { ...ADMIN, role: 'superuser' });
    const token = body.data.token;
    assert.equal((await api(base, token)('/admin/analytics/overview')).status, 200);
    db.prepare("UPDATE accounts SET role = 'salesperson' WHERE email = ?").run(ADMIN.email);
    try {
      assert.equal((await api(base, token)('/admin/analytics/overview')).status, 403);
      assert.equal((await login(base)).response.status, 401);
    } finally {
      db.prepare("UPDATE accounts SET role = 'admin' WHERE email = ?").run(ADMIN.email);
    }
  });

  test('expired sessions return session_expired and logout revokes the token', async () => {
    const first = (await login(base)).body.data.token;
    clock += 61 * 60 * 1000;
    const expired = await api(base, first)('/admin/auth/me');
    assert.equal(expired.status, 401);
    assert.equal(expired.body.code, 'session_expired');
    const second = (await login(base)).body.data.token;
    assert.equal((await api(base, second)('/admin/auth/me')).status, 200);
    await fetch(`${base}/admin/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${second}` } });
    assert.equal((await api(base, second)('/admin/auth/me')).status, 401);
    clock = START_NOW;
  });

  test('demo accounts cannot sign in unless demo mode is enabled', async () => {
    const disabled = await startServer(db, config({ demoAdminEnabled: false }));
    try {
      assert.equal((await login(disabled.base)).response.status, 401);
    } finally { disabled.server.close(); }
  });

  test('admin sign-in does not create salesperson users, sessions or logins', async () => {
    await login(base);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM accounts WHERE role = 'salesperson'").get().c, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM daily_usage').get().c, 0);
  });
});

describe('analytics metrics', () => {
  let db; let server; let base; let get;
  // last_30_days at START_NOW: 2026-10-26 00:00 IST (2026-10-25T18:30Z) to 2026-11-25 00:00 IST.
  before(async () => {
    clock = START_NOW;
    db = freshDb();
    await ensureAdminAccount(db, { ...ADMIN, name: 'Demo Admin', country: 'India', isDemo: true, now });
    addUser(db, 'sp-1', { name: 'Asha' });
    addUser(db, 'sp-2', { name: 'Ben' });
    addUser(db, 'sp-never', { name: 'Never Used' }); // eligible, no sessions at all
    addUser(db, 'sp-uk', { name: 'Uma', country: 'United Kingdom', subsidiary: 'Sharp UK' });
    addUser(db, 'legacy-admin', { name: 'Legacy Admin', role: 'admin' }); // must be excluded
    addUser(db, 'sp-disabled', { name: 'Disabled', enabled: 0 });

    // sp-1: one session, 60s foreground over a 1h wall-clock span (background excluded).
    addSession(db, 's1', 'sp-1', '2026-11-20T04:00:00.000Z', 60_000, '2026-11-20T05:00:00.000Z');
    addEvent(db, 's1', 'product_view', 'product', 'BP-51C', '2026-11-20T04:00:01.000Z');
    addEvent(db, 's1', 'feature_opened', 'view_3d', 'BP-51C', '2026-11-20T04:00:02.000Z');
    addEvent(db, 's1', 'feature_duration', 'view_3d', 'BP-51C', '2026-11-20T04:00:12.000Z', 10_000);
    addEvent(db, 's1', 'feature_duration', 'view_3d', 'BP-51C', '2026-11-20T04:00:20.000Z', 8_000);
    addEvent(db, 's1', 'hotspot_opened', 'hotspot', 'BP-51C', '2026-11-20T04:01:00.000Z', 0, { hotspot_id: 'control-panel' });
    addEvent(db, 's1', 'feature_duration', 'hotspot', 'BP-51C', '2026-11-20T04:01:05.000Z', 5_000, { hotspot_id: 'control-panel' });
    addEvent(db, 's1', 'configuration_changed', 'configuration', 'BP-51C', '2026-11-20T04:02:00.000Z', 0, { accessory_id: 'BP-DE12', action: 'add' });
    addEvent(db, 's1', 'configuration_changed', 'configuration', 'BP-51C', '2026-11-20T04:02:10.000Z', 0, { accessory_id: 'BP-DE12', action: 'remove' });
    addEvent(db, 's1', 'pdf_exported', 'pdf', 'BP-51C', '2026-11-20T04:03:00.000Z', 0, { export_id: 'x-1' });
    // Defensive: a second record with the same export ID is not a second export.
    addEvent(db, 's1', 'pdf_exported', 'pdf', 'BP-51C', '2026-11-20T04:03:01.000Z', 0, { export_id: 'x-1' });

    // sp-2: two sessions in period, one before the period.
    addSession(db, 's2', 'sp-2', '2026-11-22T10:00:00.000Z', 120_000);
    addSession(db, 's3', 'sp-2', '2026-11-23T10:00:00.000Z', 30_000);
    addEvent(db, 's3', 'feature_opened', 'ar', 'BP-70C', '2026-11-23T10:00:05.000Z');
    addSession(db, 's-old', 'sp-2', '2026-09-01T10:00:00.000Z', 999_000);
    // UK user: active.
    addSession(db, 's4', 'sp-uk', '2026-11-21T10:00:00.000Z', 45_000);
    // Disabled/legacy admin activity must not affect salesperson metrics.
    addSession(db, 's5', 'legacy-admin', '2026-11-21T10:00:00.000Z', 500_000);

    ({ server, base } = await startServer(db));
    const token = (await login(base)).body.data.token;
    get = api(base, token);
  });
  after(() => server.close());

  test('admin accounts and disabled users are excluded; never-used users are inactive', async () => {
    const { status, body } = await get('/admin/analytics/overview');
    assert.equal(status, 200);
    const s = body.data.summary;
    assert.equal(s.total_salespersons, 4); // sp-1, sp-2, sp-never, sp-uk
    assert.equal(s.active_salespersons, 3);
    assert.equal(s.inactive_salespersons, 1);
    assert.equal(s.adoption_percent, 75);
    const list = await get('/admin/analytics/salespersons?status=inactive');
    assert.deepEqual(list.body.data.items.map((i) => i.user_id), ['sp-never']);
    assert.equal(list.body.data.counts.inactive, s.inactive_salespersons);
    assert.equal(list.body.data.counts.active, s.active_salespersons);
  });

  test('session/event joins do not multiply totals; background time is excluded', async () => {
    const s = (await get('/admin/analytics/overview')).body.data.summary;
    assert.equal(s.sessions, 4); // s1, s2, s3, s4
    assert.equal(s.foreground_ms, 60_000 + 120_000 + 30_000 + 45_000);
    assert.equal(s.average_usage_per_user_ms, Math.round(255_000 / 4));
    assert.equal(s.average_usage_per_active_ms, Math.round(255_000 / 3));
    assert.equal(s.average_session_ms, Math.round(255_000 / 4));
    const detail = (await get('/admin/analytics/salespersons/sp-1')).body.data;
    assert.equal(detail.summary.foreground_ms, 60_000); // not 3,600,000 wall-clock and not ×events
    assert.equal(detail.summary.sessions, 1);
    assert.equal(detail.last_login.available, false);
  });

  test('country detail endpoint returns country summary, features and only that country salespersons', async () => {
    const indiaRes = await get('/admin/analytics/countries/India');
    assert.equal(indiaRes.status, 200);
    const d = indiaRes.body.data;
    assert.equal(d.country, 'India');
    assert.equal(d.summary.total_salespersons, 3);
    assert.equal(d.summary.active_salespersons, 2);
    assert.equal(d.summary.inactive_salespersons, 1);
    assert.equal(d.summary.average_usage_per_user_ms, Math.round(210_000 / 3));
    assert.equal(d.summary.pdf_exports, 1);
    assert.equal(d.salespersons.length, 3);
    assert.ok(d.salespersons.every((p) => p.country === 'India'));

    const missing = await get('/admin/analytics/countries/Atlantis');
    assert.equal(missing.status, 404);
  });

  test('feature opens are not double counted and PDF duplicates count once', async () => {
    const data = (await get('/admin/analytics/overview')).body.data;
    const byKey = Object.fromEntries(data.features.map((f) => [f.key, f]));
    assert.equal(byKey.view_3d.opens, 1);
    assert.equal(byKey.view_3d.duration_ms, 18_000);
    assert.equal(byKey.hotspot.opens, 1);
    assert.equal(byKey.hotspot.duration_ms, 5_000);
    assert.equal(byKey.ar.opens, 1);
    assert.equal(byKey.configuration.opens, 0);
    assert.equal(data.summary.pdf_exports, 1);
    assert.equal(data.summary.product_views, 1);
    assert.equal(data.configuration.changes, 2);
    assert.equal(data.configuration.adds, 1);
    assert.equal(data.configuration.removes, 1);
    assert.equal(data.hotspots[0].id, 'control-panel');
  });

  test('country and subsidiary filters apply consistently across sections', async () => {
    const q = '?country=India&subsidiary=Sharp%20India';
    const overview = (await get(`/admin/analytics/overview${q}`)).body.data.summary;
    const list = (await get(`/admin/analytics/salespersons${q}`)).body.data;
    const breakdown = (await get(`/admin/analytics/breakdown${q}`)).body.data;
    assert.equal(overview.total_salespersons, 3);
    assert.equal(overview.active_salespersons, 2);
    assert.equal(list.counts.all, overview.total_salespersons);
    assert.equal(list.counts.active, overview.active_salespersons);
    assert.equal(breakdown.countries.length, 1);
    assert.equal(breakdown.countries[0].total_users, overview.total_salespersons);
    assert.equal(breakdown.countries[0].foreground_ms, overview.foreground_ms);
    const uk = (await get('/admin/analytics/overview?country=United%20Kingdom')).body.data;
    assert.equal(uk.summary.foreground_ms, 45_000);
    assert.equal(uk.summary.pdf_exports, 0);
  });

  test('empty filter result returns real zeros with null ratios', async () => {
    const { body } = await get('/admin/analytics/overview?country=Atlantis');
    assert.equal(body.data.summary.total_salespersons, 0);
    assert.equal(body.data.summary.adoption_percent, null);
    assert.equal(body.data.summary.average_usage_per_active_ms, null);
    assert.equal(body.data.summary.average_session_ms, null);
    assert.equal(body.meta.freshness.has_synced_data, true);
  });

  test('trend fills every bucket and sums to the overview totals', async () => {
    const { body } = await get('/admin/analytics/trend?period=last_7_days');
    assert.equal(body.data.points.length, 7);
    const total = body.data.points.reduce((sum, p) => sum + p.foreground_ms, 0);
    assert.equal(total, 255_000);
    assert.ok(body.data.points.some((p) => p.foreground_ms === 0));
  });

  test('products rank by tracked feature duration and never invent names', async () => {
    const { body } = await get('/admin/analytics/products');
    assert.equal(body.data.items[0].product_id, 'BP-51C');
    assert.equal(body.data.items[0].feature_ms, 23_000);
    assert.equal(body.data.items[0].pdf_exports, 1);
    assert.equal(body.data.items[0].name, null);
    assert.equal(body.data.total, 2);
  });

  test('invalid query parameters are rejected', async () => {
    for (const path of ['/admin/analytics/overview?period=forever',
      '/admin/analytics/overview?country=a&country=b',
      '/admin/analytics/trend?period=last_7_days&granularity=month',
      '/admin/analytics/salespersons?page=0', '/admin/analytics/salespersons?page_size=500',
      '/admin/analytics/salespersons?sort=revenue', '/admin/analytics/products?limit=abc']) {
      assert.equal((await get(path)).status, 400, path);
    }
  });

  test('unknown and admin user IDs return 404 in salesperson detail', async () => {
    assert.equal((await get('/admin/analytics/salespersons/does-not-exist')).status, 404);
    assert.equal((await get('/admin/analytics/salespersons/legacy-admin')).status, 404);
  });
});

describe('sync retries', () => {
  test('resending the same batch does not inflate PDF exports', async () => {
    clock = START_NOW;
    const db = freshDb();
    await ensureAdminAccount(db, { ...ADMIN, name: 'Demo Admin', country: 'India', isDemo: true, now });
    await ensureSalespersonAccount(db, {
      userId: 'salesperson-001',
      name: 'Test Salesperson',
      email: 'sp1@sharp.demo',
      password: 'Sales@123',
      country: 'India',
      subsidiary: 'Sharp India',
      isDemo: true,
    });
    const { server, base } = await startServer(db);
    try {
      const spLogin = await fetch(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'sp1@sharp.demo', password: 'Sales@123' }),
      });
      const spToken = (await spLogin.json()).data.token;
      const batch = {
        schema_version: 1, batch_id: 'batch-1', device_id: 'dev-1', created_at: '2026-11-24T05:00:00.000Z',
        sessions: [{ session_id: 'ss1', user_id: 'salesperson-001', device_id: 'dev-1',
          started_at: '2026-11-24T04:00:00.000Z', ended_at: null, foreground_duration_ms: 20_000, revision: 2 }],
        events: [{ event_id: 'ev-pdf', session_id: 'ss1', event_type: 'pdf_exported', feature: 'pdf',
          product_id: 'BP-51C', occurred_at: '2026-11-24T04:00:10.000Z', duration_ms: 0, details: { export_id: 'exp-1' } }],
      };
      for (let i = 0; i < 2; i += 1) {
        const r = await fetch(`${base}/sync/batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${spToken}` },
          body: JSON.stringify(batch),
        });
        assert.equal(r.status, 200);
      }
      const token = (await login(base)).body.data.token;
      const { body } = await api(base, token)('/admin/analytics/overview?period=last_7_days');
      assert.equal(body.data.summary.pdf_exports, 1);
      assert.equal(body.data.summary.sessions, 1);
      assert.ok(body.meta.freshness.latest_batch_received_at);
    } finally { server.close(); }
  });
});

describe('period boundaries', () => {
  test('last 7 days includes today with inclusive start and exclusive end in the reporting timezone', () => {
    const p = resolvePeriod('last_7_days', START_NOW, TZ);
    assert.equal(p.start, '2026-11-17T18:30:00.000Z'); // 2026-11-18 00:00 IST
    assert.equal(p.end, '2026-11-24T18:30:00.000Z'); // 2026-11-25 00:00 IST
    assert.equal(buildBuckets(p, 'day').length, 7);
  });

  test('quarter and year use calendar starts', () => {
    assert.equal(resolvePeriod('this_quarter', START_NOW, TZ).start, '2026-09-30T18:30:00.000Z'); // Oct 1 IST
    const year = resolvePeriod('this_year', START_NOW, TZ);
    assert.equal(year.start, '2025-12-31T18:30:00.000Z'); // Jan 1 IST
    assert.equal(buildBuckets(year, 'month').length, 11);
    assert.equal(buildBuckets(year, 'quarter').length, 4);
  });

  test('a session exactly at the start is included and one exactly at the end is excluded', async () => {
    clock = START_NOW;
    const db = freshDb();
    await ensureAdminAccount(db, { ...ADMIN, name: 'Demo Admin', country: 'India', isDemo: true, now });
    addUser(db, 'sp-a');
    addSession(db, 'at-start', 'sp-a', '2026-11-17T18:30:00.000Z', 1_000);
    addSession(db, 'before', 'sp-a', '2026-11-17T18:29:59.999Z', 2_000);
    addSession(db, 'at-end', 'sp-a', '2026-11-24T18:30:00.000Z', 4_000);
    const { server, base } = await startServer(db);
    try {
      const token = (await login(base)).body.data.token;
      const { body } = await api(base, token)('/admin/analytics/overview?period=last_7_days');
      assert.equal(body.data.summary.foreground_ms, 1_000);
      assert.equal(body.data.summary.sessions, 1);
    } finally { server.close(); }
  });

  test('empty database: zero eligible users does not divide by zero', async () => {
    const db = freshDb();
    await ensureAdminAccount(db, { ...ADMIN, name: 'Demo Admin', country: 'India', isDemo: true, now });
    const { server, base } = await startServer(db);
    try {
      const token = (await login(base)).body.data.token;
      const { body } = await api(base, token)('/admin/analytics/overview');
      assert.equal(body.data.summary.total_salespersons, 0);
      assert.equal(body.data.summary.adoption_percent, null);
      assert.equal(body.meta.freshness.has_synced_data, false);
      assert.equal(body.meta.freshness.latest_batch_received_at, null);
    } finally { server.close(); }
  });
});
