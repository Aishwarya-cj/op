import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';

let databasePromise;

export function getDatabase() {
  if (!databasePromise) {
    databasePromise = initializeDatabase().catch((error) => {
      databasePromise = undefined;
      throw error;
    });
  }

  return databasePromise;
}

async function initializeDatabase() {
  const db = await SQLite.openDatabaseAsync('sharp-usage.db');

  try {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        country TEXT NOT NULL,
        subsidiary TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        foreground_duration_ms INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,
        synced_revision INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS usage_events (
        event_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        feature TEXT NOT NULL,
        product_id TEXT,
        occurred_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        details_json TEXT NOT NULL DEFAULT '{}',
        synced INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS pdf_exports (
        export_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        accessories_json TEXT NOT NULL DEFAULT '[]',
        reference_code TEXT NOT NULL,
        file_uri TEXT NOT NULL,
        created_at TEXT NOT NULL,
        analytics_recorded INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS recent_products (
        user_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        last_viewed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, product_id)
      );

      CREATE INDEX IF NOT EXISTS idx_local_events_pending
        ON usage_events(synced);

      CREATE INDEX IF NOT EXISTS idx_local_events_session
        ON usage_events(session_id);

      CREATE INDEX IF NOT EXISTS idx_local_sessions_user
        ON sessions(user_id);

      CREATE INDEX IF NOT EXISTS idx_local_pdf_user
        ON pdf_exports(user_id, created_at);
    `);

    // Existing installations keep their data; add the metadata column once.
    const columns = await db.getAllAsync('PRAGMA table_info(usage_events)');
    if (!columns.some((column) => column.name === 'details_json')) {
      try {
        await db.execAsync("ALTER TABLE usage_events ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}'");
      } catch (error) {
        const latest = await db.getAllAsync('PRAGMA table_info(usage_events)');
        if (!latest.some((column) => column.name === 'details_json')) throw error;
      }
    }

    // This installation keeps the same device ID after reopening.
    await db.runAsync(
      `INSERT OR IGNORE INTO app_settings (key, value)
       VALUES (?, ?)`,
      'device_id',
      Crypto.randomUUID()
    );

    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

export async function getLocalCounts(userId = null) {
  const db = await getDatabase();
  if (userId) {
    return db.getFirstAsync(
      `SELECT
        (SELECT COUNT(*) FROM sessions WHERE user_id = ?) AS sessions,
        (SELECT COUNT(*) FROM usage_events e JOIN sessions s ON s.session_id = e.session_id
          WHERE s.user_id = ?) AS activities,
        (SELECT COUNT(*) FROM sessions WHERE user_id = ? AND revision > synced_revision) AS pendingSessions,
        (SELECT COUNT(*) FROM usage_events e JOIN sessions s ON s.session_id = e.session_id
          WHERE s.user_id = ? AND e.synced = 0) AS pendingActivities,
        (SELECT COUNT(*) FROM sessions WHERE user_id != ? AND revision > synced_revision) AS otherUsersPendingSessions`,
      userId, userId, userId, userId, userId
    );
  }

  return db.getFirstAsync(`
    SELECT
      (SELECT COUNT(*) FROM sessions) AS sessions,
      (SELECT COUNT(*) FROM usage_events) AS activities,
      (SELECT COUNT(*) FROM sessions WHERE revision > synced_revision) AS pendingSessions,
      (SELECT COUNT(*) FROM usage_events WHERE synced = 0) AS pendingActivities,
      0 AS otherUsersPendingSessions
  `);
}

export async function recordRecentProduct(userId, productId) {
  if (!userId || !productId) return;
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO recent_products (user_id, product_id, last_viewed_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, product_id) DO UPDATE SET last_viewed_at = excluded.last_viewed_at`,
    userId, productId, new Date().toISOString()
  );
}

export async function getRecentProducts(userId, limit = 10) {
  if (!userId) return [];
  const db = await getDatabase();
  return db.getAllAsync(
    `SELECT product_id, last_viewed_at FROM recent_products
     WHERE user_id = ? ORDER BY last_viewed_at DESC LIMIT ?`,
    userId, limit
  );
}

export async function savePdfExportRecord({
  exportId, userId, productId, productName, accessories, referenceCode, fileUri, createdAt,
}) {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT OR IGNORE INTO pdf_exports
     (export_id, user_id, product_id, product_name, accessories_json, reference_code, file_uri, created_at, analytics_recorded)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    exportId, userId, productId, productName, JSON.stringify(accessories ?? []),
    referenceCode, fileUri, createdAt
  );
}

export async function markPdfExportRecorded(exportId) {
  const db = await getDatabase();
  await db.runAsync('UPDATE pdf_exports SET analytics_recorded = 1 WHERE export_id = ?', exportId);
}

export async function getPendingPdfExportRecords(userId) {
  if (!userId) return [];
  const db = await getDatabase();
  return db.getAllAsync(
    `SELECT * FROM pdf_exports WHERE user_id = ? AND analytics_recorded = 0 ORDER BY created_at ASC`,
    userId
  );
}

export async function getPdfExportHistory(userId, limit = 50) {
  if (!userId) return [];
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    `SELECT * FROM pdf_exports WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    userId, limit
  );
  return rows.map((row) => {
    let accessories = [];
    try {
      const parsed = JSON.parse(row.accessories_json);
      if (Array.isArray(parsed)) accessories = parsed;
    } catch {
      accessories = [];
    }
    return { ...row, accessories };
  });
}

// Developer-only local reset. Call ONLY after stopping tracking & auto-sync.
// Clears all local usage, sync outbox/control, PDF history, recent products,
// and rotates device_id so reset devices start cleanly without colliding with
// old backend batch/session identities.
export async function resetLocalAnalyticsDatabase() {
  const db = await getDatabase();
  const newDeviceId = Crypto.randomUUID();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const tables = await tx.getAllAsync("SELECT name FROM sqlite_master WHERE type = 'table'");
    const has = (name) => tables.some((t) => t.name === name);

    await tx.runAsync('DELETE FROM usage_events');
    await tx.runAsync('DELETE FROM sessions');
    await tx.runAsync('DELETE FROM pdf_exports');
    await tx.runAsync('DELETE FROM recent_products');
    if (has('daily_sync_outbox')) await tx.runAsync('DELETE FROM daily_sync_outbox');
    if (has('daily_sync_outbox_v2')) await tx.runAsync('DELETE FROM daily_sync_outbox_v2');
    if (has('daily_sync_control')) await tx.runAsync('DELETE FROM daily_sync_control');
    if (has('daily_sync_notices')) await tx.runAsync('DELETE FROM daily_sync_notices');

    await tx.runAsync(
      `DELETE FROM app_settings
       WHERE key = 'usage_session_state_v1'
          OR key LIKE 'pdf_export_v1:%'
          OR key LIKE 'configuration_selection_v1:%'`
    );
    await tx.runAsync(
      `INSERT INTO app_settings (key, value) VALUES ('device_id', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      newDeviceId
    );
  });
  return { newDeviceId };
}
