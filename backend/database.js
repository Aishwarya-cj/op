import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyCoreSchema, applyAuthSchema } from './schema.js';

const dataDirectory = new URL('./data/', import.meta.url);

mkdirSync(dataDirectory, { recursive: true });

const databasePath = fileURLToPath(
  new URL('./data/analytics.db', import.meta.url)
);

export const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

// Idempotent: creates missing tables/columns/indexes only. Never drops data.
applyCoreSchema(db);
applyAuthSchema(db);

// Sample identity for testing. This is not a real login.
db.prepare(`
  INSERT INTO users (
    user_id, name, country, subsidiary
  )
  VALUES (?, ?, ?, ?)
  ON CONFLICT(user_id) DO NOTHING
`).run(
  'salesperson-001',
  'Test Salesperson',
  'India',
  'Test Subsidiary'
);

export function getDatabaseStatus() {
  return {
    users: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
    sessions: db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count,
    usageEvents: db.prepare(
      'SELECT COUNT(*) AS count FROM usage_events'
    ).get().count,
  };
}

console.log('Analytics database ready.');