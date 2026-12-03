// Idempotent, backward-compatible schema. Existing tables are never dropped or
// recreated; new columns/tables/indexes are only added when missing.

function addColumnIfMissing(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((c) => c.name === column)) {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    } catch (error) {
      const latest = db.prepare(`PRAGMA table_info(${table})`).all();
      if (!latest.some((c) => c.name === column)) throw error;
    }
  }
}

export function applyCoreSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      country TEXT NOT NULL,
      subsidiary TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
        CHECK (enabled IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id),
      device_id TEXT NOT NULL,
      country TEXT NOT NULL,
      subsidiary TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      foreground_duration_ms INTEGER NOT NULL DEFAULT 0
        CHECK (foreground_duration_ms >= 0),
      revision INTEGER NOT NULL DEFAULT 1
        CHECK (revision >= 1),
      received_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS usage_events (
      event_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(session_id),
      event_type TEXT NOT NULL,
      feature TEXT NOT NULL,
      product_id TEXT,
      occurred_at TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0
        CHECK (duration_ms >= 0),
      details_json TEXT NOT NULL DEFAULT '{}',
      received_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_started
      ON sessions(user_id, started_at);

    CREATE INDEX IF NOT EXISTS idx_events_session
      ON usage_events(session_id);

    CREATE INDEX IF NOT EXISTS idx_events_occurred
      ON usage_events(occurred_at);
  `);

  // Backward-compatible columns on users for salesperson auth & last_login tracking.
  // Admin accounts remain in admin_accounts and are never counted as salespersons.
  addColumnIfMissing(db, 'users', 'role', "TEXT NOT NULL DEFAULT 'salesperson'");
  addColumnIfMissing(db, 'users', 'email', 'TEXT');
  addColumnIfMissing(db, 'users', 'password_hash', 'TEXT');
  addColumnIfMissing(db, 'users', 'is_demo', 'INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1))');
  addColumnIfMissing(db, 'users', 'last_login_at', 'TEXT');

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase
      ON users(email COLLATE NOCASE)
      WHERE email IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_sessions_started
      ON sessions(started_at);
  `);
}

export function applyAuthSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_accounts (
      admin_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      country TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    -- Only SHA-256 digests of bearer tokens are stored.
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES admin_accounts(admin_id),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires
      ON admin_sessions(expires_at);

    -- Salesperson bearer sessions (separate from admin_sessions).
    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_user_sessions_expires
      ON user_sessions(expires_at);
  `);
}
