import { localDateKey } from '../analytics/periods.js';

// Simplified 4-table centralized database schema:
//   1. accounts       — salespersons & admins (role = 'salesperson' | 'admin')
//   2. auth_sessions  — SHA-256 hashed Bearer tokens for both roles
//   3. daily_usage    — 1 row per salesperson per calendar day (YYYY-MM-DD)
//   4. sync_batches   — idempotent upload receipts (prevents duplicate counting)
//
// Also includes a one-time idempotent migration from the legacy 7-table schema
// (users, admin_accounts, user_sessions, admin_sessions, sessions, usage_events).

function hasTable(db, name) {
  return Boolean(
    db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  );
}

export function applySchema(db, { timezone = 'Asia/Kolkata' } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      user_id TEXT PRIMARY KEY,
      role TEXT NOT NULL DEFAULT 'salesperson'
        CHECK (role IN ('salesperson', 'admin')),
      email TEXT,
      name TEXT NOT NULL,
      country TEXT NOT NULL,
      subsidiary TEXT NOT NULL DEFAULT '',
      password_hash TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0
        CHECK (is_demo IN (0, 1)),
      enabled INTEGER NOT NULL DEFAULT 1
        CHECK (enabled IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      last_login_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_email_nocase
      ON accounts(email COLLATE NOCASE)
      WHERE email IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_accounts_role_country
      ON accounts(role, enabled, country, subsidiary);

    -- Only SHA-256 digests of bearer tokens are stored.
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(user_id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('salesperson', 'admin')),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
      ON auth_sessions(expires_at);

    -- 1 row per salesperson per calendar day (YYYY-MM-DD in reporting timezone).
    CREATE TABLE IF NOT EXISTS daily_usage (
      user_id TEXT NOT NULL REFERENCES accounts(user_id),
      date TEXT NOT NULL,
      country TEXT NOT NULL,
      subsidiary TEXT NOT NULL,
      sessions_count INTEGER NOT NULL DEFAULT 0 CHECK (sessions_count >= 0),
      foreground_ms INTEGER NOT NULL DEFAULT 0 CHECK (foreground_ms >= 0),
      view_3d_ms INTEGER NOT NULL DEFAULT 0 CHECK (view_3d_ms >= 0),
      view_3d_opens INTEGER NOT NULL DEFAULT 0 CHECK (view_3d_opens >= 0),
      config_ms INTEGER NOT NULL DEFAULT 0 CHECK (config_ms >= 0),
      config_opens INTEGER NOT NULL DEFAULT 0 CHECK (config_opens >= 0),
      config_changes INTEGER NOT NULL DEFAULT 0 CHECK (config_changes >= 0),
      config_adds INTEGER NOT NULL DEFAULT 0 CHECK (config_adds >= 0),
      config_removes INTEGER NOT NULL DEFAULT 0 CHECK (config_removes >= 0),
      hotspot_ms INTEGER NOT NULL DEFAULT 0 CHECK (hotspot_ms >= 0),
      hotspot_opens INTEGER NOT NULL DEFAULT 0 CHECK (hotspot_opens >= 0),
      ar_ms INTEGER NOT NULL DEFAULT 0 CHECK (ar_ms >= 0),
      ar_opens INTEGER NOT NULL DEFAULT 0 CHECK (ar_opens >= 0),
      pdf_exports INTEGER NOT NULL DEFAULT 0 CHECK (pdf_exports >= 0),
      product_views INTEGER NOT NULL DEFAULT 0 CHECK (product_views >= 0),
      products_json TEXT NOT NULL DEFAULT '{}',
      accessories_json TEXT NOT NULL DEFAULT '{}',
      hotspots_json TEXT NOT NULL DEFAULT '{}',
      sync_state_json TEXT NOT NULL DEFAULT '{}',
      last_activity_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, date)
    );

    CREATE INDEX IF NOT EXISTS idx_daily_usage_date
      ON daily_usage(date);

    CREATE INDEX IF NOT EXISTS idx_daily_usage_country_date
      ON daily_usage(country, date);

    CREATE TABLE IF NOT EXISTS sync_batches (
      batch_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      received_at TEXT NOT NULL,
      response_json TEXT NOT NULL
    );
  `);

  migrateLegacySchemaIfPresent(db, timezone);
}

// Backward-compatible named exports used by scripts and tests.
export function applyCoreSchema(db, options) {
  applySchema(db, options);
}

export function applyAuthSchema(db, options) {
  applySchema(db, options);
}

function emptyDayRecord(userId, date, country, subsidiary, updatedAt) {
  return {
    user_id: userId,
    date,
    country: country || '',
    subsidiary: subsidiary || '',
    sessions_count: 0,
    foreground_ms: 0,
    view_3d_ms: 0,
    view_3d_opens: 0,
    config_ms: 0,
    config_opens: 0,
    config_changes: 0,
    config_adds: 0,
    config_removes: 0,
    hotspot_ms: 0,
    hotspot_opens: 0,
    ar_ms: 0,
    ar_opens: 0,
    pdf_exports: 0,
    product_views: 0,
    products: {},
    accessories: {},
    hotspots: {},
    syncState: { sessions: {}, eventIds: [], exportIds: [] },
    last_activity_at: null,
    updated_at: updatedAt,
  };
}

function migrateLegacySchemaIfPresent(db, timezone) {
  const legacyTables = ['users', 'admin_accounts', 'user_sessions', 'admin_sessions', 'sessions', 'usage_events'];
  if (!legacyTables.some((t) => hasTable(db, t))) return;

  const nowIso = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (hasTable(db, 'users')) {
      const oldUsers = db.prepare('SELECT * FROM users').all();
      const insertAcc = db.prepare(`INSERT INTO accounts (
        user_id, role, email, name, country, subsidiary, password_hash, is_demo, enabled, created_at, last_login_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING`);
      for (const u of oldUsers) {
        const role = u.role === 'admin' ? 'admin' : 'salesperson';
        insertAcc.run(
          u.user_id, role, u.email ?? null, u.name, u.country, u.subsidiary ?? '',
          u.password_hash ?? null, u.is_demo ?? 0, u.enabled ?? 1, nowIso, u.last_login_at ?? null
        );
      }
    }

    if (hasTable(db, 'admin_accounts')) {
      const oldAdmins = db.prepare('SELECT * FROM admin_accounts').all();
      const insertAcc = db.prepare(`INSERT INTO accounts (
        user_id, role, email, name, country, subsidiary, password_hash, is_demo, enabled, created_at, last_login_at
      ) VALUES (?, 'admin', ?, ?, ?, '', ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING`);
      for (const a of oldAdmins) {
        insertAcc.run(
          a.admin_id, a.email, a.name, a.country, a.password_hash,
          a.is_demo ?? 0, a.enabled ?? 1, a.created_at ?? nowIso, a.last_login_at ?? null
        );
      }
    }

    if (hasTable(db, 'user_sessions')) {
      const oldTokens = db.prepare('SELECT * FROM user_sessions').all();
      const insertTok = db.prepare(`INSERT INTO auth_sessions
        (token_hash, user_id, role, created_at, expires_at, revoked_at)
        VALUES (?, ?, 'salesperson', ?, ?, ?) ON CONFLICT(token_hash) DO NOTHING`);
      for (const t of oldTokens) {
        insertTok.run(t.token_hash, t.user_id, t.created_at, t.expires_at, t.revoked_at ?? null);
      }
    }

    if (hasTable(db, 'admin_sessions')) {
      const oldTokens = db.prepare('SELECT * FROM admin_sessions').all();
      const insertTok = db.prepare(`INSERT INTO auth_sessions
        (token_hash, user_id, role, created_at, expires_at, revoked_at)
        VALUES (?, ?, 'admin', ?, ?, ?) ON CONFLICT(token_hash) DO NOTHING`);
      for (const t of oldTokens) {
        insertTok.run(t.token_hash, t.admin_id, t.created_at, t.expires_at, t.revoked_at ?? null);
      }
    }

    // Roll up legacy sessions + usage_events into daily_usage (only if daily_usage is currently empty).
    const existingDays = db.prepare('SELECT COUNT(*) AS c FROM daily_usage').get().c;
    if (existingDays === 0 && hasTable(db, 'sessions')) {
      const dayMap = new Map();
      const getDay = (userId, date, country, subsidiary, updatedAt) => {
        const key = `${userId}|${date}`;
        if (!dayMap.has(key)) dayMap.set(key, emptyDayRecord(userId, date, country, subsidiary, updatedAt));
        return dayMap.get(key);
      };

      const oldSessions = db.prepare('SELECT * FROM sessions').all();
      const sessionById = new Map();
      for (const s of oldSessions) {
        sessionById.set(s.session_id, s);
        const date = localDateKey(s.started_at, timezone);
        const day = getDay(s.user_id, date, s.country, s.subsidiary, s.received_at ?? nowIso);
        day.sessions_count += 1;
        day.foreground_ms += Number(s.foreground_duration_ms ?? 0);
        day.syncState.sessions[s.session_id] = {
          device_id: s.device_id,
          started_at: s.started_at,
          ended_at: s.ended_at ?? null,
          revision: s.revision ?? 1,
          foreground_ms: Number(s.foreground_duration_ms ?? 0),
        };
        if (!day.last_activity_at || s.started_at > day.last_activity_at) day.last_activity_at = s.started_at;
        if (s.received_at && s.received_at > day.updated_at) day.updated_at = s.received_at;
      }

      if (hasTable(db, 'usage_events')) {
        const oldEvents = db.prepare('SELECT * FROM usage_events').all();
        for (const ev of oldEvents) {
          const s = sessionById.get(ev.session_id);
          if (!s) continue;
          const date = localDateKey(ev.occurred_at, timezone);
          const day = getDay(s.user_id, date, s.country, s.subsidiary, ev.received_at ?? nowIso);
          let details = {};
          try { details = JSON.parse(ev.details_json || '{}'); } catch {}
          applyEventToDayRecord(day, { ...ev, details });
        }
      }

      const upsertDay = db.prepare(`INSERT INTO daily_usage (
        user_id, date, country, subsidiary, sessions_count, foreground_ms,
        view_3d_ms, view_3d_opens, config_ms, config_opens, config_changes, config_adds, config_removes,
        hotspot_ms, hotspot_opens, ar_ms, ar_opens, pdf_exports, product_views,
        products_json, accessories_json, hotspots_json, sync_state_json, last_activity_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, date) DO NOTHING`);

      for (const d of dayMap.values()) {
        upsertDay.run(
          d.user_id, d.date, d.country, d.subsidiary, d.sessions_count, d.foreground_ms,
          d.view_3d_ms, d.view_3d_opens, d.config_ms, d.config_opens, d.config_changes, d.config_adds, d.config_removes,
          d.hotspot_ms, d.hotspot_opens, d.ar_ms, d.ar_opens, d.pdf_exports, d.product_views,
          JSON.stringify(d.products), JSON.stringify(d.accessories), JSON.stringify(d.hotspots),
          JSON.stringify(d.syncState), d.last_activity_at, d.updated_at
        );
      }
    }

    // Drop legacy tables once migrated so only the 4 simplified tables remain.
    db.exec(`
      DROP TABLE IF EXISTS usage_events;
      DROP TABLE IF EXISTS sessions;
      DROP TABLE IF EXISTS user_sessions;
      DROP TABLE IF EXISTS admin_sessions;
      DROP TABLE IF EXISTS users;
      DROP TABLE IF EXISTS admin_accounts;
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Shared helper used by both legacy migration and live POST /sync/batch rollups.
export function applyEventToDayRecord(day, ev) {
  const details = ev.details ?? {};
  const duration = Number(ev.duration_ms ?? 0);
  const pid = ev.product_id ?? null;

  const ensureProduct = (productId) => {
    if (!productId) return null;
    if (!day.products[productId]) {
      day.products[productId] = {
        views: 0,
        feature_ms: 0,
        opens: { view_3d: 0, configuration: 0, hotspot: 0, ar: 0 },
        pdf_exports: 0,
        configuration_changes: 0,
      };
    }
    return day.products[productId];
  };

  if (ev.occurred_at && (!day.last_activity_at || ev.occurred_at > day.last_activity_at)) {
    day.last_activity_at = ev.occurred_at;
  }

  if (ev.event_type === 'product_view') {
    day.product_views += 1;
    const p = ensureProduct(pid);
    if (p) p.views += 1;
  } else if (ev.event_type === 'feature_opened') {
    const p = ensureProduct(pid);
    if (ev.feature === 'view_3d') {
      day.view_3d_opens += 1;
      if (p) p.opens.view_3d += 1;
    } else if (ev.feature === 'configuration') {
      day.config_opens += 1;
      if (p) p.opens.configuration += 1;
    } else if (ev.feature === 'ar') {
      day.ar_opens += 1;
      if (p) p.opens.ar += 1;
    }
  } else if (ev.event_type === 'hotspot_opened') {
    day.hotspot_opens += 1;
    const p = ensureProduct(pid);
    if (p) p.opens.hotspot += 1;
    const hid = details.hotspot_id ?? '__unspecified__';
    if (!day.hotspots[hid]) day.hotspots[hid] = { opens: 0, duration_ms: 0 };
    day.hotspots[hid].opens += 1;
  } else if (ev.event_type === 'feature_duration') {
    const p = ensureProduct(pid);
    if (p) p.feature_ms += duration;
    if (ev.feature === 'view_3d') day.view_3d_ms += duration;
    else if (ev.feature === 'configuration') day.config_ms += duration;
    else if (ev.feature === 'ar') day.ar_ms += duration;
    else if (ev.feature === 'hotspot') {
      day.hotspot_ms += duration;
      const hid = details.hotspot_id ?? '__unspecified__';
      if (!day.hotspots[hid]) day.hotspots[hid] = { opens: 0, duration_ms: 0 };
      day.hotspots[hid].duration_ms += duration;
    }
  } else if (ev.event_type === 'configuration_changed') {
    day.config_changes += 1;
    if (details.action === 'add') day.config_adds += 1;
    else if (details.action === 'remove') day.config_removes += 1;
    const p = ensureProduct(pid);
    if (p) p.configuration_changes += 1;
    const aid = details.accessory_id ?? '__unspecified__';
    if (!day.accessories[aid]) day.accessories[aid] = { changes: 0, adds: 0, removes: 0 };
    day.accessories[aid].changes += 1;
    if (details.action === 'add') day.accessories[aid].adds += 1;
    else if (details.action === 'remove') day.accessories[aid].removes += 1;
  } else if (ev.event_type === 'pdf_exported') {
    const exportKey = details.export_id ?? ev.event_id;
    const exportSet = new Set(day.syncState.exportIds ?? []);
    if (!exportSet.has(exportKey)) {
      day.syncState.exportIds = [...exportSet, exportKey];
      day.pdf_exports += 1;
      const p = ensureProduct(pid);
      if (p) p.pdf_exports += 1;
    }
  }
}
