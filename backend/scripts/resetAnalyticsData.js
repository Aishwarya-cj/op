// Developer-only fresh-start backend reset. Never runs on startup.
//
// Default: preserves accounts, schema and .env.
// node scripts/resetAnalyticsData.js --confirm RESET-SHARP-ANALYTICS
//
// Optional: also deletes accounts.
// node scripts/resetAnalyticsData.js --include-accounts --confirm RESET-SHARP-ANALYTICS-AND-ACCOUNTS
//
// Stop activity/sync and reset all test devices before running this script.
// Stop the backend server before resetting its database.

import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyCoreSchema, applyAuthSchema } from '../src/db/schema.js';

export function resetAnalyticsDatabase(
  db,
  { includeAccounts = false } = {}
) {
  applyCoreSchema(db);
  applyAuthSchema(db);

  const hasTable = (name) =>
    Boolean(
      db
        .prepare(
          `SELECT 1 AS found
           FROM sqlite_master
           WHERE type = 'table' AND name = ?`
        )
        .get(name)
    );

  const counts = {};

  db.exec('BEGIN IMMEDIATE');

  try {
    // Delete child records before their parent records.
    counts.usage_events = db
      .prepare('DELETE FROM usage_events')
      .run().changes;

    counts.sessions = db
      .prepare('DELETE FROM sessions')
      .run().changes;

    counts.sync_batches = hasTable('sync_batches')
      ? db.prepare('DELETE FROM sync_batches').run().changes
      : 0;

    counts.user_sessions = db
      .prepare('DELETE FROM user_sessions')
      .run().changes;

    counts.admin_sessions = db
      .prepare('DELETE FROM admin_sessions')
      .run().changes;

    if (includeAccounts) {
      counts.users = db
        .prepare('DELETE FROM users')
        .run().changes;

      counts.admin_accounts = db
        .prepare('DELETE FROM admin_accounts')
        .run().changes;
    } else {
      // Preserve account definitions and clear login history.
      db
        .prepare('UPDATE users SET last_login_at = NULL')
        .run();

      db
        .prepare('UPDATE admin_accounts SET last_login_at = NULL')
        .run();

      counts.users_preserved = db
        .prepare('SELECT COUNT(*) AS c FROM users')
        .get().c;

      counts.admin_accounts_preserved = db
        .prepare('SELECT COUNT(*) AS c FROM admin_accounts')
        .get().c;
    }

    db.exec('COMMIT');

    return counts;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Importing this module in tests does not execute the reset command.
const isMain =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  const args = process.argv.slice(2);
  const includeAccounts = args.includes('--include-accounts');

  const confirmIndex = args.indexOf('--confirm');
  const phrase =
    confirmIndex >= 0 ? args[confirmIndex + 1] : null;

  const requiredPhrase = includeAccounts
    ? 'RESET-SHARP-ANALYTICS-AND-ACCOUNTS'
    : 'RESET-SHARP-ANALYTICS';

  if (phrase !== requiredPhrase) {
    console.error(
      'Confirmation required. Re-run with:\n' +
      '  node scripts/resetAnalyticsData.js ' +
      (includeAccounts ? '--include-accounts ' : '') +
      `--confirm ${requiredPhrase}`
    );

    process.exit(1);
  }

  const databasePath = fileURLToPath(
    new URL('../data/analytics.db', import.meta.url)
  );

  let db;

  try {
    // Refuse to create a new database if the expected file is missing.
    db = new DatabaseSync(databasePath, {
      enableForeignKeyConstraints: true,
      open: false,
    });

    // Verify the expected database exists before opening it.
    const { existsSync } = await import('node:fs');

    if (!existsSync(databasePath)) {
      throw new Error(
        `Database not found: ${databasePath}. Check the backend database path.`
      );
    }

    db.open();

    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);

    const summary = resetAnalyticsDatabase(db, {
      includeAccounts,
    });

    console.log(
      'Backend analytics reset completed:',
      JSON.stringify(summary, null, 2)
    );

    console.log(
      includeAccounts
        ? 'Accounts were deleted. Re-run setup:demo-admin and setup:demo-salespersons.'
        : 'Preserved: users, admin_accounts, schema, and .env.'
    );
  } catch (error) {
    console.error('Backend analytics reset failed:', error.message);
    process.exitCode = 1;
  } finally {
    if (db?.isOpen) {
      db.close();
    }
  }
}