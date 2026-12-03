// Platform-independent sync policy. SQLite, network, auth context and clock are
// injected so scheduling/retry/ownership/acknowledgement/cleanup can be tested cleanly.
//
// Ownership-safe design:
// - Outbox is keyed per user_id (daily_sync_outbox_v2).
// - Snapshots only include sessions & events belonging to the authenticated user.
// - Pending records for User A remain untouched when User B logs in and syncs.
// - Uploads carry Authorization: Bearer <token> and backend verifies ownership.
// - After valid server acknowledgement, confirmed analytics rows are deleted in
//   the same SQLite transaction that clears the outbox; active sessions,
//   in-flight events, quotes, PDFs, selections, and receipts are preserved.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS daily_sync_control (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    policy_id TEXT NOT NULL,
    last_success_ms INTEGER,
    next_due_ms INTEGER NOT NULL,
    lease_owner TEXT,
    lease_until_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS daily_sync_outbox_v2 (
    user_id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL UNIQUE,
    payload_json TEXT NOT NULL,
    attempts_in_cycle INTEGER NOT NULL DEFAULT 0,
    total_attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_ms INTEGER NOT NULL,
    blocked INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    notified_error_kind TEXT
  );
  CREATE TABLE IF NOT EXISTS daily_sync_notices (
    user_id TEXT PRIMARY KEY,
    notice_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    batch_id TEXT,
    created_at_ms INTEGER NOT NULL
  );
`;

const LEGACY_PRUNE_LIMIT = 500;

export function utf8Bytes(value) {
  let size = 0;
  for (const character of value) {
    const point = character.codePointAt(0);
    size += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return size;
}

export function formatSyncSuccessMessage({ uploadedActivities = 0, uploadedSessions = 0 }) {
  if (uploadedActivities > 0) {
    return `Usage synced · ${uploadedActivities} ${uploadedActivities === 1 ? 'activity' : 'activities'} uploaded.`;
  }
  if (uploadedSessions > 0) {
    return `Usage synced · ${uploadedSessions} ${uploadedSessions === 1 ? 'session' : 'sessions'} uploaded.`;
  }
  return 'Usage synced.';
}

export function createDailySyncEngine({
  getDatabase, uuid, config, fetchRequest = (...args) => fetch(...args),
  now = () => Date.now(), canRun = () => true, networkAvailable = async () => true,
  getAuthContext = async () => null, legacyPruneLimit = LEGACY_PRUNE_LIMIT,
}) {
  let initialized;
  let inFlight;
  const listeners = new Set();
  const policyId = `daily-v1:${config.intervalMs}`;
  const asTime = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
  const outcome = (result, message, extra = {}) => ({
    result, message, uploadedSessions: 0, uploadedActivities: 0, ...extra,
  });

  function emit(event) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Never allow a UI listener failure to interrupt sync bookkeeping.
      }
    }
  }

  function subscribeSyncEvents(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  async function write(db, callback) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        let value;
        await db.withExclusiveTransactionAsync(async (tx) => { value = await callback(tx); });
        return value;
      } catch (error) {
        if (attempt >= 5 || !/locked|SQLITE_BUSY/i.test(error.message)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }

  async function readActiveTrackedSessionId(tx) {
    try {
      const row = await tx.getFirstAsync(
        'SELECT value FROM app_settings WHERE key = ?', 'usage_session_state_v1'
      );
      if (!row?.value) return null;
      const parsed = JSON.parse(row.value);
      return typeof parsed?.sessionId === 'string' ? parsed.sessionId : null;
    } catch {
      return null;
    }
  }

  // Bounded cleanup of rows already marked synced by older app versions.
  // Preserves all pending rows (synced = 0, revision > synced_revision),
  // active sessions (ended_at IS NULL), never-synced sessions (synced_revision = 0),
  // and any session currently referenced by usage_session_state_v1.
  async function pruneLegacySyncedAnalytics(tx, { userId = null, activeTrackedSessionId = null, limit = legacyPruneLimit } = {}) {
    const safeLimit = Math.max(1, Math.floor(limit));
    let deletedEvents = 0;
    let deletedSessions = 0;

    if (userId) {
      const evRes = await tx.runAsync(
        `DELETE FROM usage_events
         WHERE event_id IN (
           SELECT e.event_id FROM usage_events e
           JOIN sessions s ON s.session_id = e.session_id
           WHERE e.synced = 1 AND s.user_id = ?
           LIMIT ?
         )`,
        userId, safeLimit
      );
      deletedEvents = evRes?.changes ?? 0;

      const sessRes = await tx.runAsync(
        `DELETE FROM sessions
         WHERE session_id IN (
           SELECT s.session_id FROM sessions s
           WHERE s.user_id = ?
             AND s.ended_at IS NOT NULL
             AND s.synced_revision > 0
             AND s.synced_revision >= s.revision
             AND (? IS NULL OR s.session_id != ?)
             AND NOT EXISTS (SELECT 1 FROM usage_events e WHERE e.session_id = s.session_id)
           LIMIT ?
         )`,
        userId, activeTrackedSessionId, activeTrackedSessionId, safeLimit
      );
      deletedSessions = sessRes?.changes ?? 0;
    } else {
      const evRes = await tx.runAsync(
        `DELETE FROM usage_events
         WHERE event_id IN (
           SELECT event_id FROM usage_events WHERE synced = 1 LIMIT ?
         )`,
        safeLimit
      );
      deletedEvents = evRes?.changes ?? 0;

      const sessRes = await tx.runAsync(
        `DELETE FROM sessions
         WHERE session_id IN (
           SELECT s.session_id FROM sessions s
           WHERE s.ended_at IS NOT NULL
             AND s.synced_revision > 0
             AND s.synced_revision >= s.revision
             AND (? IS NULL OR s.session_id != ?)
             AND NOT EXISTS (SELECT 1 FROM usage_events e WHERE e.session_id = s.session_id)
           LIMIT ?
         )`,
        activeTrackedSessionId, activeTrackedSessionId, safeLimit
      );
      deletedSessions = sessRes?.changes ?? 0;
    }

    return { deletedEvents, deletedSessions };
  }

  async function database() {
    if (!initialized) {
      initialized = (async () => {
        const db = await getDatabase();
        await db.execAsync(SCHEMA);
        await write(db, async (tx) => {
          // Idempotent column upgrade for existing daily_sync_outbox_v2 installations.
          const outboxCols = await tx.getAllAsync('PRAGMA table_info(daily_sync_outbox_v2)');
          if (!outboxCols.some((c) => c.name === 'notified_error_kind')) {
            await tx.runAsync('ALTER TABLE daily_sync_outbox_v2 ADD COLUMN notified_error_kind TEXT');
          }

          // Migrate any legacy single-row daily_sync_outbox into daily_sync_outbox_v2
          // without discarding pending records.
          const legacyTable = await tx.getFirstAsync(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'daily_sync_outbox'"
          );
          if (legacyTable) {
            const legacy = await tx.getFirstAsync('SELECT * FROM daily_sync_outbox WHERE id = 1');
            if (legacy) {
              try {
                const payload = JSON.parse(legacy.payload_json);
                const ownerUserId = payload?.sessions?.[0]?.user_id;
                if (ownerUserId) {
                  await tx.runAsync(
                    `INSERT OR IGNORE INTO daily_sync_outbox_v2
                     (user_id, batch_id, payload_json, attempts_in_cycle, total_attempts, next_attempt_ms, blocked, last_error)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    ownerUserId, legacy.batch_id, legacy.payload_json, legacy.attempts_in_cycle,
                    legacy.total_attempts, legacy.next_attempt_ms, legacy.blocked, legacy.last_error
                  );
                }
              } catch {
                // Leave legacy row untouched if malformed.
              }
              await tx.runAsync('DELETE FROM daily_sync_outbox WHERE id = 1');
            }
          }

          await tx.runAsync(
            `INSERT OR IGNORE INTO daily_sync_control (id, policy_id, next_due_ms)
             VALUES (1, ?, ?)`,
            policyId, now() + config.intervalMs
          );
          const control = await tx.getFirstAsync('SELECT * FROM daily_sync_control WHERE id=1');
          const outbox = await tx.getFirstAsync('SELECT user_id FROM daily_sync_outbox_v2 LIMIT 1');
          if (control.policy_id !== policyId && !outbox) {
            await tx.runAsync(
              'UPDATE daily_sync_control SET policy_id=?, next_due_ms=? WHERE id=1',
              policyId, (control.last_success_ms ?? now()) + config.intervalMs
            );
          }

          // Bounded pass to clean up rows already marked synced by older app versions.
          const activeTrackedSessionId = await readActiveTrackedSessionId(tx);
          await pruneLegacySyncedAnalytics(tx, { activeTrackedSessionId, limit: legacyPruneLimit });
        });
        return db;
      })().catch((error) => { initialized = undefined; throw error; });
    }
    return initialized;
  }

  async function saveBackgroundNotice(tx, { userId, kind, message, batchId }) {
    const noticeId = uuid();
    await tx.runAsync(
      `INSERT INTO daily_sync_notices (user_id, notice_id, kind, message, batch_id, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         notice_id = excluded.notice_id,
         kind = excluded.kind,
         message = excluded.message,
         batch_id = excluded.batch_id,
         created_at_ms = excluded.created_at_ms`,
      userId, noticeId, kind, message, batchId ?? null, now()
    );
    return noticeId;
  }

  // Atomically reads and deletes any pending background sync notice for this user
  // so it is shown at most once and never leaked to another salesperson.
  async function consumePendingSyncNotice(userId) {
    if (!userId) return null;
    const db = await database();
    return write(db, async (tx) => {
      const row = await tx.getFirstAsync(
        'SELECT notice_id, kind, message, batch_id, created_at_ms FROM daily_sync_notices WHERE user_id = ?',
        userId
      );
      if (!row) return null;
      await tx.runAsync('DELETE FROM daily_sync_notices WHERE user_id = ? AND notice_id = ?', userId, row.notice_id);
      return {
        noticeId: row.notice_id,
        kind: row.kind,
        message: row.message,
        batchId: row.batch_id,
        createdAtMs: row.created_at_ms,
      };
    });
  }

  async function getSyncStatus(userId = null) {
    const db = await database();
    const control = await db.getFirstAsync('SELECT * FROM daily_sync_control WHERE id=1');
    const auth = userId ? { userId } : await getAuthContext();
    const targetUser = auth?.userId ?? null;
    const batch = targetUser
      ? await db.getFirstAsync(
        `SELECT batch_id, attempts_in_cycle, total_attempts, next_attempt_ms, blocked, last_error
         FROM daily_sync_outbox_v2 WHERE user_id = ?`,
        targetUser
      )
      : null;
    return {
      lastSuccessAt: asTime(control.last_success_ms),
      nextDueAt: asTime(control.next_due_ms),
      batchId: batch?.batch_id ?? null,
      attemptsInCycle: batch?.attempts_in_cycle ?? 0,
      totalAttempts: batch?.total_attempts ?? 0,
      nextAttemptAt: asTime(batch?.next_attempt_ms),
      blocked: Boolean(batch?.blocked),
      lastError: batch?.last_error ?? null,
    };
  }

  async function acquire(db, owner) {
    const changed = await db.runAsync(
      `UPDATE daily_sync_control SET lease_owner=?, lease_until_ms=?
       WHERE id=1 AND lease_until_ms <= ?`,
      owner, now() + config.leaseMs, now()
    );
    return changed.changes === 1;
  }

  async function snapshot(db, userId) {
    return write(db, async (tx) => {
      const existing = await tx.getFirstAsync('SELECT * FROM daily_sync_outbox_v2 WHERE user_id = ?', userId);
      if (existing) return existing;
      const control = await tx.getFirstAsync('SELECT * FROM daily_sync_control WHERE id=1');
      if (now() < control.next_due_ms) return null;

      // Include ONLY this authenticated salesperson's pending records.
      const sessions = await tx.getAllAsync(
        `SELECT session_id, user_id, device_id, started_at, ended_at, foreground_duration_ms, revision
         FROM sessions
         WHERE user_id = ?
           AND (revision > synced_revision OR session_id IN (SELECT session_id FROM usage_events WHERE synced=0))
         ORDER BY started_at, session_id`,
        userId
      );
      if (!sessions.length) return null;

      const eventRows = await tx.getAllAsync(
        `SELECT e.event_id, e.session_id, e.event_type, e.feature, e.product_id,
                e.occurred_at, e.duration_ms, e.details_json
         FROM usage_events e
         JOIN sessions s ON s.session_id = e.session_id
         WHERE e.synced = 0 AND s.user_id = ?
         ORDER BY e.occurred_at, e.event_id`,
        userId
      );
      const events = eventRows.map(({ details_json, ...event }) => ({
        ...event, details: JSON.parse(details_json),
      }));

      const device = await tx.getFirstAsync('SELECT value FROM app_settings WHERE key=?', 'device_id');
      const payload = {
        schema_version: 1,
        batch_id: uuid(),
        device_id: device.value,
        created_at: asTime(now()),
        sessions,
        events,
      };
      if (sessions.some((s) => s.device_id !== payload.device_id)) {
        throw new Error('Pending data contains another device ID. Review the local database.');
      }
      const serialized = JSON.stringify(payload);
      if (utf8Bytes(serialized) > config.maxPayloadBytes) {
        throw new Error('Pending data exceeds the 4 MiB batch limit. Nothing was discarded; payload splitting needs a policy decision.');
      }
      await tx.runAsync(
        `INSERT INTO daily_sync_outbox_v2 (user_id, batch_id, payload_json, next_attempt_ms)
         VALUES (?, ?, ?, ?)`,
        userId, payload.batch_id, serialized, now()
      );
      return tx.getFirstAsync('SELECT * FROM daily_sync_outbox_v2 WHERE user_id = ?', userId);
    });
  }

  function retryTime(attempt) {
    return now() + (attempt <= config.retryDelaysMs.length
      ? config.retryDelaysMs[attempt - 1] : config.recoveryDelayMs);
  }

  function validateAck(ack, payload) {
    if (ack?.status !== 'ok' || ack.batch_id !== payload.batch_id
      || !Array.isArray(ack.acknowledged_sessions) || !Array.isArray(ack.acknowledged_event_ids)
      || ack.acknowledged_sessions.length !== payload.sessions.length
      || ack.acknowledged_event_ids.length !== payload.events.length) {
      throw new Error('Invalid batch acknowledgement. The same stored batch will be retried.');
    }
    const expectedSessions = new Map(payload.sessions.map((s) => [s.session_id, s.revision]));
    const expectedEvents = new Set(payload.events.map((e) => e.event_id));
    const seen = new Set();
    for (const s of ack.acknowledged_sessions) {
      if (!s || seen.has(s.session_id) || expectedSessions.get(s.session_id) !== s.revision) {
        throw new Error('Session acknowledgement does not match the uploaded snapshot.');
      }
      seen.add(s.session_id);
    }
    if (new Set(ack.acknowledged_event_ids).size !== expectedEvents.size
      || !ack.acknowledged_event_ids.every((id) => expectedEvents.has(id))) {
      throw new Error('Activity acknowledgement does not match the uploaded snapshot.');
    }
  }

  async function perform(source) {
    if (!canRun(source)) return outcome('deferred', 'Foreground sync has priority while the app is active.');
    const auth = await getAuthContext();
    if (!auth?.userId || !auth?.token) {
      return outcome('reauth_required', 'Sign in as a salesperson to upload pending usage.');
    }
    const batchOwner = auth.userId;

    const db = await database();
    const owner = uuid();
    if (!await acquire(db, owner)) return outcome('busy', 'Another sync attempt is already running.');
    let uploadStarted = false;
    try {
      let batch = await db.getFirstAsync('SELECT * FROM daily_sync_outbox_v2 WHERE user_id = ?', batchOwner);
      const control = await db.getFirstAsync('SELECT * FROM daily_sync_control WHERE id=1');
      if (!batch && now() < control.next_due_ms) {
        return outcome('not_due', `Next upload due: ${new Date(control.next_due_ms).toLocaleString()}`);
      }
      if (batch?.blocked) return outcome('blocked', batch.last_error);
      if (batch && now() < batch.next_attempt_ms) {
        return outcome('retry_wait', `Retry eligible after ${new Date(batch.next_attempt_ms).toLocaleString()}`);
      }
      if (!await networkAvailable()) return outcome('offline', 'Offline. Saved data remains pending.');
      if (!canRun(source)) return outcome('deferred', 'Sync deferred until an execution opportunity.');
      batch = batch ?? await snapshot(db, batchOwner);
      if (!batch) return outcome('no_pending', 'No pending data for this account. No API request made.');
      const payload = JSON.parse(batch.payload_json);

      const attempt = batch.attempts_in_cycle >= 4 ? 1 : batch.attempts_in_cycle + 1;
      const retryAt = retryTime(attempt);
      await db.runAsync(
        `UPDATE daily_sync_outbox_v2 SET attempts_in_cycle=?,
         total_attempts=total_attempts+1, next_attempt_ms=?, last_error=? WHERE user_id=?`,
        attempt, retryAt, 'Previous attempt did not finish or has not been acknowledged.', batchOwner
      );
      await db.runAsync(
        'UPDATE daily_sync_control SET lease_until_ms=? WHERE id=1 AND lease_owner=?',
        now() + config.leaseMs, owner
      );

      // Signal upload progress ONLY now that an actual HTTP upload is starting.
      uploadStarted = true;
      emit({
        type: 'upload_start',
        userId: batchOwner,
        source,
        batchId: batch.batch_id,
        sessions: payload.sessions.length,
        activities: payload.events.length,
      });

      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), config.requestTimeoutMs);
      let response;
      let ack;
      try {
        response = await fetchRequest(`${config.apiUrl}/sync/batch`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sync-Source': source,
            Authorization: `Bearer ${auth.token}`,
          },
          body: batch.payload_json,
          signal: abort.signal,
        });
        ack = await response.json();
        if (!response.ok) {
          const error = new Error(ack?.error ?? `HTTP ${response.status}`);
          error.httpStatus = response.status;
          const seconds = Number(response.headers?.get?.('Retry-After'));
          if (Number.isFinite(seconds) && seconds > 0) error.retryAfterMs = seconds * 1000;
          throw error;
        }
        validateAck(ack, payload);
      } catch (error) {
        const isReauth = error.httpStatus === 401;
        const noticeKind = isReauth ? 'reauth_required' : 'error';
        const userNoticeMessage = isReauth
          ? 'Sign in required to sync your saved usage data.'
          : 'Sync interrupted. Your activity is saved on this phone.';
        const shouldNotify = batch.notified_error_kind !== noticeKind;

        if (isReauth) {
          const message = 'Session expired. Sign in online to upload pending usage.';
          await write(db, async (tx) => {
            await tx.runAsync(
              `UPDATE daily_sync_outbox_v2 SET last_error=?, blocked=0, next_attempt_ms=?, notified_error_kind=?
               WHERE user_id=? AND batch_id=?`,
              message, retryAt, noticeKind, batchOwner, batch.batch_id
            );
            if (source === 'background' && shouldNotify) {
              await saveBackgroundNotice(tx, {
                userId: batchOwner, kind: noticeKind, message: userNoticeMessage, batchId: batch.batch_id,
              });
            }
          });
          emit({
            type: 'upload_end',
            userId: batchOwner,
            source,
            status: noticeKind,
            batchId: batch.batch_id,
            message: userNoticeMessage,
            shouldNotify,
          });
          return outcome('reauth_required', message);
        }

        const permanent = error.httpStatus >= 400 && error.httpStatus < 500
          && ![408, 425, 429].includes(error.httpStatus);
        const message = error.name === 'AbortError' ? 'Upload timed out.' : error.message;
        await write(db, async (tx) => {
          await tx.runAsync(
            `UPDATE daily_sync_outbox_v2 SET last_error=?, blocked=?, next_attempt_ms=?, notified_error_kind=?
             WHERE user_id=? AND batch_id=?`,
            message, permanent ? 1 : 0,
            Math.max(retryAt, now() + (error.retryAfterMs ?? 0)), noticeKind, batchOwner, batch.batch_id
          );
          if (source === 'background' && shouldNotify) {
            await saveBackgroundNotice(tx, {
              userId: batchOwner, kind: noticeKind, message: userNoticeMessage, batchId: batch.batch_id,
            });
          }
        });
        emit({
          type: 'upload_end',
          userId: batchOwner,
          source,
          status: noticeKind,
          batchId: batch.batch_id,
          message: userNoticeMessage,
          shouldNotify,
        });
        return outcome(
          permanent ? 'blocked' : 'retry_pending',
          permanent ? `Action needed: ${message}`
            : `Attempt ${attempt}/4 failed: ${message} Data retained for retry.`
        );
      } finally {
        clearTimeout(timeout);
      }

      const uploadedSessions = ack.acknowledged_sessions.length;
      const uploadedActivities = ack.acknowledged_event_ids.length;
      const userSuccessMessage = formatSyncSuccessMessage({ uploadedActivities, uploadedSessions });
      let cleanupStats = { deletedEvents: 0, deletedSessions: 0, legacyDeletedEvents: 0, legacyDeletedSessions: 0 };
      let noticeId = uuid();

      // Atomic post-acknowledgement bookkeeping + safe cleanup + outbox removal.
      // If this transaction fails, the outbox batch remains intact and will be retried
      // using the backend's idempotent batch receipt.
      try {
        await write(db, async (tx) => {
          const lease = await tx.getFirstAsync('SELECT lease_owner FROM daily_sync_control WHERE id=1');
          if (lease.lease_owner !== owner) {
            throw new Error('Sync ownership changed; acknowledgement will be recovered on retry.');
          }

          const activeTrackedSessionId = await readActiveTrackedSessionId(tx);

          // 1. Update synced_revision for acknowledged sessions scoped to batchOwner.
          for (const s of ack.acknowledged_sessions) {
            await tx.runAsync(
              `UPDATE sessions SET synced_revision=MAX(synced_revision, ?)
               WHERE session_id=? AND user_id=? AND revision>=?`,
              s.revision, s.session_id, batchOwner, s.revision
            );
          }

          // 2. Delete ONLY explicitly acknowledged usage_events belonging to batchOwner.
          //    New events created while the upload was in flight remain untouched (synced=0).
          for (const eventId of ack.acknowledged_event_ids) {
            const del = await tx.runAsync(
              `DELETE FROM usage_events
               WHERE event_id=?
                 AND session_id IN (SELECT session_id FROM sessions WHERE user_id=?)`,
              eventId, batchOwner
            );
            cleanupStats.deletedEvents += del?.changes ?? 0;
          }

          // 3. Delete ONLY closed sessions belonging to batchOwner whose latest local
          //    revision was acknowledged, that are no longer referenced by the tracker,
          //    and that have zero remaining local events.
          for (const s of ack.acknowledged_sessions) {
            const del = await tx.runAsync(
              `DELETE FROM sessions
               WHERE session_id=?
                 AND user_id=?
                 AND ended_at IS NOT NULL
                 AND synced_revision >= revision
                 AND (? IS NULL OR session_id != ?)
                 AND NOT EXISTS (SELECT 1 FROM usage_events e WHERE e.session_id = sessions.session_id)`,
              s.session_id, batchOwner, activeTrackedSessionId, activeTrackedSessionId
            );
            cleanupStats.deletedSessions += del?.changes ?? 0;
          }

          // 4. Bounded cleanup of any remaining legacy already-synced rows for batchOwner.
          const legacy = await pruneLegacySyncedAnalytics(tx, {
            userId: batchOwner, activeTrackedSessionId, limit: legacyPruneLimit,
          });
          cleanupStats.legacyDeletedEvents = legacy.deletedEvents;
          cleanupStats.legacyDeletedSessions = legacy.deletedSessions;

          // 5. Advance schedule and remove the confirmed outbox batch.
          await tx.runAsync(
            'UPDATE daily_sync_control SET last_success_ms=?, next_due_ms=?, policy_id=? WHERE id=1',
            now(), now() + config.intervalMs, policyId
          );
          await tx.runAsync(
            'DELETE FROM daily_sync_outbox_v2 WHERE user_id=? AND batch_id=?',
            batchOwner, batch.batch_id
          );

          // 6. Persist notice for background sync (shown once on next app open);
          //    clear any stale background notice when foreground sync succeeds.
          if (source === 'background') {
            noticeId = await saveBackgroundNotice(tx, {
              userId: batchOwner, kind: 'success', message: userSuccessMessage, batchId: batch.batch_id,
            });
          } else {
            await tx.runAsync('DELETE FROM daily_sync_notices WHERE user_id=?', batchOwner);
          }
        });
      } catch (cleanupError) {
        emit({
          type: 'upload_end',
          userId: batchOwner,
          source,
          status: 'error',
          batchId: batch.batch_id,
          message: 'Sync interrupted. Your activity is saved on this phone.',
          shouldNotify: batch.notified_error_kind !== 'error',
        });
        throw cleanupError;
      }

      emit({
        type: 'upload_end',
        userId: batchOwner,
        source,
        status: 'success',
        noticeId,
        batchId: batch.batch_id,
        message: userSuccessMessage,
        shouldNotify: true,
        uploadedSessions,
        uploadedActivities,
      });

      return outcome('synced', userSuccessMessage, {
        batchId: batch.batch_id,
        uploadedSessions,
        uploadedActivities,
        ...cleanupStats,
      });
    } finally {
      if (uploadStarted) {
        // Ensure any unexpected exception still dismisses progress indicators.
      }
      await db.runAsync(
        'UPDATE daily_sync_control SET lease_owner=NULL, lease_until_ms=0 WHERE id=1 AND lease_owner=?',
        owner
      );
    }
  }

  function syncNow(source = 'foreground') {
    if (!['foreground', 'background'].includes(source)) throw new Error('Invalid sync source.');
    if (!inFlight) inFlight = perform(source).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  async function retryAfterFix() {
    const auth = await getAuthContext();
    if (!auth?.userId) return outcome('reauth_required', 'Sign in as a salesperson first.');
    const db = await database();
    await db.runAsync(
      `UPDATE daily_sync_outbox_v2 SET blocked=0, attempts_in_cycle=0,
       next_attempt_ms=?, last_error=NULL, notified_error_kind=NULL WHERE user_id=? AND blocked=1`,
      now(), auth.userId
    );
    return syncNow('foreground');
  }

  return {
    syncNow,
    getSyncStatus,
    retryAfterFix,
    subscribeSyncEvents,
    consumePendingSyncNotice,
    resetInitialized: () => { initialized = undefined; },
  };
}
