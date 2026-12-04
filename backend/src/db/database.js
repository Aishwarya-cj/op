import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySchema } from './schema.js';
import { loadConfig } from '../config.js';

// Always resolves to backend/data/analytics.db unless DATABASE_PATH is explicitly set.
const defaultDatabasePath = fileURLToPath(
  new URL('../../data/analytics.db', import.meta.url)
);
const databasePath = process.env.DATABASE_PATH?.trim() || defaultDatabasePath;

mkdirSync(dirname(databasePath), { recursive: true });

export const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

// Idempotent 4-table schema (accounts, auth_sessions, daily_usage, sync_batches)
// with automatic one-time migration from the legacy 7-table schema if present.
applySchema(db, { timezone: loadConfig().reportingTimezone });

export function getDatabaseStatus() {
  return {
    accounts: db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count,
    salespersons: db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'salesperson'").get().count,
    admins: db.prepare("SELECT COUNT(*) AS count FROM accounts WHERE role = 'admin'").get().count,
    dailyUsageRows: db.prepare('SELECT COUNT(*) AS count FROM daily_usage').get().count,
    syncBatches: db.prepare('SELECT COUNT(*) AS count FROM sync_batches').get().count,
  };
}

console.log('Analytics database ready (4-table daily_usage schema).');
