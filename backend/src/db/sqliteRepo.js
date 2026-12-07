// Async repository implementation backed by local SQLite (node:sqlite).
// Implements the exact same interface as dynamoRepo.js so auth, batchSync,
// and analytics run identically in local dev, automated tests, and AWS Lambda.

function parseJsonSafe(raw, fallback) {
  try {
    const parsed = JSON.parse(raw || '');
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function hydrateDayRow(row) {
  if (!row) return null;
  const syncState = parseJsonSafe(row.sync_state_json, {});
  return {
    user_id: row.user_id,
    date: row.date,
    country: row.country,
    subsidiary: row.subsidiary,
    sessions_count: Number(row.sessions_count ?? 0),
    foreground_ms: Number(row.foreground_ms ?? 0),
    view_3d_ms: Number(row.view_3d_ms ?? 0),
    view_3d_opens: Number(row.view_3d_opens ?? 0),
    config_ms: Number(row.config_ms ?? 0),
    config_opens: Number(row.config_opens ?? 0),
    config_changes: Number(row.config_changes ?? 0),
    config_adds: Number(row.config_adds ?? 0),
    config_removes: Number(row.config_removes ?? 0),
    hotspot_ms: Number(row.hotspot_ms ?? 0),
    hotspot_opens: Number(row.hotspot_opens ?? 0),
    ar_ms: Number(row.ar_ms ?? 0),
    ar_opens: Number(row.ar_opens ?? 0),
    pdf_exports: Number(row.pdf_exports ?? 0),
    product_views: Number(row.product_views ?? 0),
    products: parseJsonSafe(row.products_json, {}),
    accessories: parseJsonSafe(row.accessories_json, {}),
    hotspots: parseJsonSafe(row.hotspots_json, {}),
    syncState: {
      sessions: syncState.sessions ?? {},
      eventIds: Array.isArray(syncState.eventIds) ? syncState.eventIds : [],
      exportIds: Array.isArray(syncState.exportIds) ? syncState.exportIds : [],
    },
    last_activity_at: row.last_activity_at ?? null,
    updated_at: row.updated_at,
  };
}

export function isRepo(candidate) {
  return Boolean(candidate && typeof candidate === 'object' && typeof candidate.getAccountById === 'function');
}

export function resolveRepo(dbOrRepo) {
  return isRepo(dbOrRepo) ? dbOrRepo : createSqliteRepo(dbOrRepo);
}

export function createSqliteRepo(db) {
  return {
    kind: 'sqlite',

    async getAccountById(userId) {
      return db.prepare('SELECT * FROM accounts WHERE user_id = ?').get(userId) ?? null;
    },

    async getAccountByEmail(email, { role = null } = {}) {
      if (role) {
        return db.prepare('SELECT * FROM accounts WHERE email = ? COLLATE NOCASE AND role = ?')
          .get(email, role) ?? null;
      }
      return db.prepare('SELECT * FROM accounts WHERE email = ? COLLATE NOCASE').get(email) ?? null;
    },

    async listAccounts({ role = null, enabled = null, country = null, subsidiary = null } = {}) {
      const clauses = [];
      const params = [];
      if (role !== null) { clauses.push('role = ?'); params.push(role); }
      if (enabled !== null) { clauses.push('enabled = ?'); params.push(enabled ? 1 : 0); }
      if (country !== null) { clauses.push('country = ?'); params.push(country); }
      if (subsidiary !== null) { clauses.push('subsidiary = ?'); params.push(subsidiary); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      return db.prepare(`SELECT * FROM accounts ${where}`).all(...params);
    },

    async putAccountIfAbsent(account) {
      const existingId = db.prepare('SELECT user_id FROM accounts WHERE user_id = ?').get(account.user_id);
      if (existingId) return { created: false, user_id: existingId.user_id };
      if (account.email) {
        const existingEmail = db.prepare('SELECT user_id FROM accounts WHERE email = ? COLLATE NOCASE').get(account.email);
        if (existingEmail) return { created: false, user_id: existingEmail.user_id };
      }
      const res = db.prepare(`INSERT INTO accounts (
        user_id, role, email, name, country, subsidiary, password_hash, is_demo, enabled, created_at, last_login_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING`).run(
        account.user_id,
        account.role,
        account.email ?? null,
        account.name,
        account.country,
        account.subsidiary ?? '',
        account.password_hash ?? null,
        account.is_demo ? 1 : 0,
        account.enabled === 0 ? 0 : 1,
        account.created_at ?? new Date().toISOString(),
        account.last_login_at ?? null
      );
      return { created: res.changes > 0, user_id: account.user_id };
    },

    async createAuthSession({ token_hash, user_id, role, created_at, expires_at, pruneBeforeIso }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (pruneBeforeIso) {
          db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL').run(pruneBeforeIso);
        }
        db.prepare(`INSERT INTO auth_sessions (token_hash, user_id, role, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?)`).run(token_hash, user_id, role, created_at, expires_at);
        db.prepare('UPDATE accounts SET last_login_at = ? WHERE user_id = ?').run(created_at, user_id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    async getAuthSessionWithAccount(tokenHash) {
      const row = db.prepare(`SELECT s.expires_at, s.revoked_at, s.role AS token_role, a.*
        FROM auth_sessions s JOIN accounts a ON a.user_id = s.user_id
        WHERE s.token_hash = ?`).get(tokenHash);
      if (!row) return null;
      return {
        expires_at: row.expires_at,
        revoked_at: row.revoked_at ?? null,
        token_role: row.token_role,
        account: {
          user_id: row.user_id,
          role: row.role,
          email: row.email,
          name: row.name,
          country: row.country,
          subsidiary: row.subsidiary,
          password_hash: row.password_hash,
          is_demo: row.is_demo,
          enabled: row.enabled,
          created_at: row.created_at,
          last_login_at: row.last_login_at,
        },
      };
    },

    async revokeAuthSession(tokenHash, revokedAt) {
      db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
        .run(revokedAt, tokenHash);
    },

    async getSyncBatch(batchId) {
      return db.prepare('SELECT * FROM sync_batches WHERE batch_id = ?').get(batchId) ?? null;
    },

    async getLatestSyncBatch() {
      const exists = db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'sync_batches'").get();
      if (!exists) return null;
      return db.prepare(
        'SELECT batch_id, device_id, received_at FROM sync_batches ORDER BY received_at DESC LIMIT 1'
      ).get() ?? null;
    },

    async countSyncBatches() {
      const exists = db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'sync_batches'").get();
      if (!exists) return 0;
      return db.prepare('SELECT COUNT(*) AS count FROM sync_batches').get().count;
    },

    async getDailyUsage(userId, date) {
      const row = db.prepare('SELECT * FROM daily_usage WHERE user_id = ? AND date = ?').get(userId, date);
      return hydrateDayRow(row);
    },

    async listDailyUsageByRange({ startDate, endDate, userId = null }) {
      if (userId) {
        return db.prepare(
          'SELECT * FROM daily_usage WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC'
        ).all(userId, startDate, endDate).map(hydrateDayRow);
      }
      return db.prepare(
        'SELECT * FROM daily_usage WHERE date >= ? AND date <= ? ORDER BY date ASC'
      ).all(startDate, endDate).map(hydrateDayRow);
    },

    async listDailyUsageAll({ userId = null } = {}) {
      if (userId) {
        return db.prepare('SELECT * FROM daily_usage WHERE user_id = ?').all(userId).map(hydrateDayRow);
      }
      return db.prepare('SELECT * FROM daily_usage').all().map(hydrateDayRow);
    },

    async saveBatchAndDaysAtomic({ batch, days }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = db.prepare('SELECT batch_id FROM sync_batches WHERE batch_id = ?').get(batch.batch_id);
        if (existing) {
          const err = new Error('Batch ID already committed.');
          err.code = 'BATCH_CONFLICT';
          throw err;
        }

        const upsertDay = db.prepare(`INSERT INTO daily_usage (
          user_id, date, country, subsidiary, sessions_count, foreground_ms,
          view_3d_ms, view_3d_opens, config_ms, config_opens, config_changes, config_adds, config_removes,
          hotspot_ms, hotspot_opens, ar_ms, ar_opens, pdf_exports, product_views,
          products_json, accessories_json, hotspots_json, sync_state_json, last_activity_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET
          country = excluded.country,
          subsidiary = excluded.subsidiary,
          sessions_count = excluded.sessions_count,
          foreground_ms = excluded.foreground_ms,
          view_3d_ms = excluded.view_3d_ms,
          view_3d_opens = excluded.view_3d_opens,
          config_ms = excluded.config_ms,
          config_opens = excluded.config_opens,
          config_changes = excluded.config_changes,
          config_adds = excluded.config_adds,
          config_removes = excluded.config_removes,
          hotspot_ms = excluded.hotspot_ms,
          hotspot_opens = excluded.hotspot_opens,
          ar_ms = excluded.ar_ms,
          ar_opens = excluded.ar_opens,
          pdf_exports = excluded.pdf_exports,
          product_views = excluded.product_views,
          products_json = excluded.products_json,
          accessories_json = excluded.accessories_json,
          hotspots_json = excluded.hotspots_json,
          sync_state_json = excluded.sync_state_json,
          last_activity_at = excluded.last_activity_at,
          updated_at = excluded.updated_at`);

        for (const d of days) {
          upsertDay.run(
            d.user_id, d.date, d.country, d.subsidiary, d.sessions_count, d.foreground_ms,
            d.view_3d_ms, d.view_3d_opens, d.config_ms, d.config_opens, d.config_changes, d.config_adds, d.config_removes,
            d.hotspot_ms, d.hotspot_opens, d.ar_ms, d.ar_opens, d.pdf_exports, d.product_views,
            JSON.stringify(d.products ?? {}),
            JSON.stringify(d.accessories ?? {}),
            JSON.stringify(d.hotspots ?? {}),
            JSON.stringify(d.syncState ?? { sessions: {}, eventIds: [], exportIds: [] }),
            d.last_activity_at ?? null,
            d.updated_at
          );
        }

        db.prepare(`INSERT INTO sync_batches
          (batch_id, device_id, payload_sha256, received_at, response_json)
          VALUES (?, ?, ?, ?, ?)`).run(
          batch.batch_id, batch.device_id, batch.payload_sha256, batch.received_at, batch.response_json
        );

        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    async getStatus() {
      return {
        storage: 'sqlite',
        accounts: db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count,
        salespersons: db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'salesperson'").get().count,
        admins: db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'admin'").get().count,
        dailyUsageRows: db.prepare('SELECT COUNT(*) AS count FROM daily_usage').get().count,
        syncBatches: db.prepare('SELECT COUNT(*) AS count FROM sync_batches').get().count,
      };
    },
  };
}
