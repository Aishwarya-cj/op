import { createHash } from 'node:crypto';
import { localDateKey } from '../analytics/periods.js';
import { applyEventToDayRecord } from '../db/schema.js';
import { isRepo, resolveRepo } from '../db/sqliteRepo.js';

export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const eventTypes = new Set([
  'product_view', 'configuration_changed', 'hotspot_opened',
  'feature_opened', 'feature_duration', 'pdf_exported',
]);
const text = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200;
const time = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v))
  && new Date(v).toISOString() === v;
const integer = (v) => Number.isSafeInteger(v) && v >= 0;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function parseDetails(raw) {
  const details = raw.details ?? {};
  if (typeof details !== 'object' || Array.isArray(details) || details === null) {
    fail('Invalid activity details.');
  }
  if (raw.event_type === 'configuration_changed') {
    if (raw.feature !== 'configuration' || !text(raw.product_id)
      || !text(details.accessory_id) || !['add', 'remove'].includes(details.action)
      || Object.keys(details).some((key) => !['accessory_id', 'action'].includes(key))) {
      fail('Configuration change needs product, accessory_id and action: add or remove.');
    }
    return { accessory_id: details.accessory_id, action: details.action };
  }
  if (raw.event_type === 'hotspot_opened'
    || (raw.event_type === 'feature_duration' && raw.feature === 'hotspot')) {
    if (raw.feature !== 'hotspot' || !text(raw.product_id) || !text(details.hotspot_id)
      || Object.keys(details).some((key) => key !== 'hotspot_id')) {
      fail('Hotspot activity needs product and hotspot_id.');
    }
    return { hotspot_id: details.hotspot_id };
  }
  if (raw.event_type === 'pdf_exported') {
    if (raw.feature !== 'pdf' || !text(raw.product_id) || !text(details.export_id)
      || Object.keys(details).some((key) => key !== 'export_id')) {
      fail('PDF export needs product and export_id.');
    }
    return { export_id: details.export_id };
  }
  if (raw.event_type === 'feature_opened' || raw.event_type === 'feature_duration') {
    if (!['view_3d', 'configuration', 'ar'].includes(raw.feature) || !text(raw.product_id)) {
      fail('Invalid feature or missing product.');
    }
  }
  if (Object.keys(details).length) fail('Unexpected details for this activity type.');
  return {};
}

// Rolls incoming mobile sync batches directly into the simplified 4-table
// schema: 1 row per (user_id, date) in daily_usage, plus 1 idempotent receipt
// row in sync_batches. Works identically on SQLite (local) and DynamoDB (AWS).
export function createBatchSync(dbOrRepo, { timezone = 'Asia/Kolkata' } = {}) {
  if (!isRepo(dbOrRepo) && dbOrRepo && typeof dbOrRepo.exec === 'function') {
    dbOrRepo.exec(`CREATE TABLE IF NOT EXISTS sync_batches (
      batch_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      received_at TEXT NOT NULL,
      response_json TEXT NOT NULL
    )`);
  }
  const repo = resolveRepo(dbOrRepo);

  async function loadDayRow(userId, date, country, subsidiary, receivedAt, cache) {
    const cacheKey = `${userId}|${date}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const existing = await repo.getDailyUsage(userId, date);
    let record;
    if (existing) {
      record = {
        ...existing,
        country: country || existing.country,
        subsidiary: subsidiary || existing.subsidiary,
        products: structuredClone(existing.products ?? {}),
        accessories: structuredClone(existing.accessories ?? {}),
        hotspots: structuredClone(existing.hotspots ?? {}),
        syncState: {
          sessions: structuredClone(existing.syncState?.sessions ?? {}),
          eventIds: [...(existing.syncState?.eventIds ?? [])],
          exportIds: [...(existing.syncState?.exportIds ?? [])],
        },
        updated_at: receivedAt,
      };
    } else {
      record = {
        user_id: userId,
        date,
        country,
        subsidiary,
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
        updated_at: receivedAt,
      };
    }
    cache.set(cacheKey, record);
    return record;
  }

  return async function saveBatch(body, { authenticatedUserId = null } = {}) {
    if (!body || body.schema_version !== 1 || !text(body.batch_id)
      || !text(body.device_id) || !time(body.created_at)
      || !Array.isArray(body.sessions) || !Array.isArray(body.events)
      || body.sessions.length === 0) {
      fail('Expected schema_version, batch_id, device_id, created_at, sessions and events.');
    }

    const serialized = JSON.stringify(body);
    if (Buffer.byteLength(serialized) > MAX_PAYLOAD_BYTES) fail('Batch exceeds 4 MiB.', 413);
    const hash = createHash('sha256').update(serialized).digest('hex');

    const existingReceipt = await repo.getSyncBatch(body.batch_id);
    if (existingReceipt) {
      if (existingReceipt.payload_sha256 !== hash || existingReceipt.device_id !== body.device_id) {
        fail('Batch ID was reused with different content.', 409);
      }
      return JSON.parse(existingReceipt.response_json);
    }

    const receivedAt = new Date().toISOString();
    const dayCache = new Map();
    const accountCache = new Map();
    const batchSessions = new Map(); // session_id -> { session, user }
    const acknowledgedSessions = [];

    for (const raw of body.sessions) {
      if (!raw || typeof raw !== 'object') fail('Invalid session.');
      const s = {
        session_id: raw.session_id,
        user_id: raw.user_id,
        device_id: raw.device_id,
        started_at: raw.started_at,
        ended_at: raw.ended_at ?? null,
        foreground_duration_ms: raw.foreground_duration_ms,
        revision: raw.revision,
      };
      if (![s.session_id, s.user_id, s.device_id].every(text)
        || s.device_id !== body.device_id || batchSessions.has(s.session_id)
        || !time(s.started_at) || (s.ended_at !== null && !time(s.ended_at))
        || !integer(s.foreground_duration_ms) || !integer(s.revision) || s.revision < 1) {
        fail('Invalid session fields, device or duplicate session ID.');
      }
      if (s.ended_at !== null && (Date.parse(s.ended_at) < Date.parse(s.started_at)
        || s.foreground_duration_ms > Date.parse(s.ended_at) - Date.parse(s.started_at))) {
        fail('Session duration or end time is invalid.');
      }
      if (authenticatedUserId && s.user_id !== authenticatedUserId) {
        fail('Session user_id does not match the authenticated salesperson.', 403);
      }

      let user = accountCache.get(s.user_id);
      if (user === undefined) {
        user = await repo.getAccountById(s.user_id);
        accountCache.set(s.user_id, user);
      }
      if (!user || !user.enabled || user.role !== 'salesperson') {
        fail('Unknown or disabled salesperson.', 403);
      }

      const date = localDateKey(s.started_at, timezone);
      const day = await loadDayRow(user.user_id, date, user.country, user.subsidiary, receivedAt, dayCache);
      const old = day.syncState.sessions[s.session_id];

      if (old) {
        if (old.device_id !== s.device_id || old.started_at !== s.started_at) {
          fail('Session identity conflict.', 409);
        }
        if (old.revision === s.revision
          && (old.ended_at !== s.ended_at || old.foreground_ms !== s.foreground_duration_ms)) {
          fail('Same session revision has different data.', 409);
        }
        if (s.revision > old.revision) {
          if (s.foreground_duration_ms < old.foreground_ms
            || (old.ended_at !== null && old.ended_at !== s.ended_at)) {
            fail('Session duration decreased or a closed session was changed.', 409);
          }
          const deltaMs = s.foreground_duration_ms - old.foreground_ms;
          day.foreground_ms += deltaMs;
          day.syncState.sessions[s.session_id] = {
            device_id: s.device_id,
            started_at: s.started_at,
            ended_at: s.ended_at,
            revision: s.revision,
            foreground_ms: s.foreground_duration_ms,
          };
        }
      } else {
        day.sessions_count += 1;
        day.foreground_ms += s.foreground_duration_ms;
        day.syncState.sessions[s.session_id] = {
          device_id: s.device_id,
          started_at: s.started_at,
          ended_at: s.ended_at,
          revision: s.revision,
          foreground_ms: s.foreground_duration_ms,
        };
      }

      if (!day.last_activity_at || s.started_at > day.last_activity_at) {
        day.last_activity_at = s.started_at;
      }
      day.updated_at = receivedAt;

      batchSessions.set(s.session_id, { session: s, user });
      acknowledgedSessions.push({ session_id: s.session_id, revision: s.revision });
    }

    const batchEventIds = new Set();
    for (const raw of body.events) {
      if (!raw || typeof raw !== 'object') fail('Invalid activity.');
      const details = parseDetails(raw);
      const e = {
        event_id: raw.event_id,
        session_id: raw.session_id,
        event_type: raw.event_type,
        feature: raw.feature,
        product_id: raw.product_id ?? null,
        occurred_at: raw.occurred_at,
        duration_ms: raw.duration_ms ?? 0,
        details,
      };
      if (![e.event_id, e.session_id, e.feature].every(text)
        || !eventTypes.has(e.event_type) || !time(e.occurred_at)
        || (e.product_id !== null && !text(e.product_id)) || !integer(e.duration_ms)
        || (e.event_type !== 'feature_duration' && e.duration_ms !== 0)
        || batchEventIds.has(e.event_id) || !batchSessions.has(e.session_id)) {
        fail('Invalid activity, duplicate ID or missing session in batch.');
      }
      batchEventIds.add(e.event_id);

      const { session, user } = batchSessions.get(e.session_id);
      const occurred = Date.parse(e.occurred_at);
      if (occurred < Date.parse(session.started_at)
        || (session.ended_at !== null && occurred > Date.parse(session.ended_at))
        || e.duration_ms > occurred - Date.parse(session.started_at)) {
        fail('Activity time or duration is outside its session.');
      }

      const evDate = localDateKey(e.occurred_at, timezone);
      const day = await loadDayRow(user.user_id, evDate, user.country, user.subsidiary, receivedAt, dayCache);
      const seenEvents = new Set(day.syncState.eventIds);
      if (!seenEvents.has(e.event_id)) {
        day.syncState.eventIds.push(e.event_id);
        applyEventToDayRecord(day, e);
        day.updated_at = receivedAt;
      }
    }

    const response = {
      status: 'ok',
      batch_id: body.batch_id,
      received_at: receivedAt,
      acknowledged_sessions: acknowledgedSessions,
      acknowledged_event_ids: [...batchEventIds],
    };

    try {
      await repo.saveBatchAndDaysAtomic({
        days: [...dayCache.values()],
        batch: {
          batch_id: body.batch_id,
          device_id: body.device_id,
          payload_sha256: hash,
          received_at: receivedAt,
          response_json: JSON.stringify(response),
        },
      });
      return response;
    } catch (error) {
      if (error?.code === 'BATCH_CONFLICT') {
        const raced = await repo.getSyncBatch(body.batch_id);
        if (raced && raced.payload_sha256 === hash && raced.device_id === body.device_id) {
          return JSON.parse(raced.response_json);
        }
        fail('Batch ID was reused with different content.', 409);
      }
      throw error;
    }
  };
}
