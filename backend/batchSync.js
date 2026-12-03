import { createHash } from 'node:crypto';

export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const eventTypes = new Set(['product_view', 'configuration_changed', 'hotspot_opened',
    'feature_opened', 'feature_duration', 'pdf_exported']);
const text = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200;
const time = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v))
    && new Date(v).toISOString() === v;
const integer = (v) => Number.isSafeInteger(v) && v >= 0;
function fail(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    throw error;
}

function detailsFor(raw) {
    const details = raw.details ?? {};
    if (typeof details !== 'object' || Array.isArray(details) || details === null) fail('Invalid activity details.');
    if (raw.event_type === 'configuration_changed') {
        if (raw.feature !== 'configuration' || !text(raw.product_id)
            || !text(details.accessory_id) || !['add', 'remove'].includes(details.action)
            || Object.keys(details).some((key) => !['accessory_id', 'action'].includes(key))) {
            fail('Configuration change needs product, accessory_id and action: add or remove.');
        }
        return JSON.stringify({ accessory_id: details.accessory_id, action: details.action });
    }
    if (raw.event_type === 'hotspot_opened'
        || (raw.event_type === 'feature_duration' && raw.feature === 'hotspot')) {
        if (raw.feature !== 'hotspot' || !text(raw.product_id) || !text(details.hotspot_id)
            || Object.keys(details).some((key) => key !== 'hotspot_id')) {
            fail('Hotspot activity needs product and hotspot_id.');
        }
        return JSON.stringify({ hotspot_id: details.hotspot_id });
    }
    if (raw.event_type === 'pdf_exported') {
        if (raw.feature !== 'pdf' || !text(raw.product_id) || !text(details.export_id)
            || Object.keys(details).some((key) => key !== 'export_id')) {
            fail('PDF export needs product and export_id.');
        }
        return JSON.stringify({ export_id: details.export_id });
    }
    if (raw.event_type === 'feature_opened' || raw.event_type === 'feature_duration') {
        if (!['view_3d', 'configuration', 'ar'].includes(raw.feature) || !text(raw.product_id)) {
            fail('Invalid feature or missing product.');
        }
    }
    if (Object.keys(details).length) fail('Unexpected details for this activity type.');
    return '{}';
}

export function createBatchSync(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS sync_batches (
    batch_id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    payload_sha256 TEXT NOT NULL,
    received_at TEXT NOT NULL,
    response_json TEXT NOT NULL
  )`);

    return function saveBatch(body, { authenticatedUserId = null } = {}) {
        if (!body || body.schema_version !== 1 || !text(body.batch_id)
            || !text(body.device_id) || !time(body.created_at)
            || !Array.isArray(body.sessions) || !Array.isArray(body.events)
            || body.sessions.length === 0) {
            fail('Expected schema_version, batch_id, device_id, created_at, sessions and events.');
        }
        const serialized = JSON.stringify(body);
        if (Buffer.byteLength(serialized) > MAX_PAYLOAD_BYTES) fail('Batch exceeds 4 MiB.', 413);
        const hash = createHash('sha256').update(serialized).digest('hex');
        db.exec('BEGIN IMMEDIATE');
        try {
            const receipt = db.prepare('SELECT * FROM sync_batches WHERE batch_id = ?').get(body.batch_id);
            if (receipt) {
                if (receipt.payload_sha256 !== hash || receipt.device_id !== body.device_id) {
                    fail('Batch ID was reused with different content.', 409);
                }
                db.exec('COMMIT');
                return JSON.parse(receipt.response_json);
            }

            const receivedAt = new Date().toISOString();
            const sessions = [];
            const sessionIds = new Set();
            for (const raw of body.sessions) {
                if (!raw || typeof raw !== 'object') fail('Invalid session.');
                const s = {
                    session_id: raw.session_id, user_id: raw.user_id, device_id: raw.device_id,
                    started_at: raw.started_at, ended_at: raw.ended_at ?? null,
                    foreground_duration_ms: raw.foreground_duration_ms, revision: raw.revision,
                };
                if (![s.session_id, s.user_id, s.device_id].every(text)
                    || s.device_id !== body.device_id || sessionIds.has(s.session_id)
                    || !time(s.started_at) || (s.ended_at !== null && !time(s.ended_at))
                    || !integer(s.foreground_duration_ms) || !integer(s.revision) || s.revision < 1) {
                    fail('Invalid session fields, device or duplicate session ID.');
                }
                if (s.ended_at !== null && (Date.parse(s.ended_at) < Date.parse(s.started_at)
                    || s.foreground_duration_ms > Date.parse(s.ended_at) - Date.parse(s.started_at))) {
                    fail('Session duration or end time is invalid.');
                }
                sessionIds.add(s.session_id);
                if (authenticatedUserId && s.user_id !== authenticatedUserId) {
                    fail('Session user_id does not match the authenticated salesperson.', 403);
                }
                const user = db.prepare('SELECT * FROM users WHERE user_id = ?').get(s.user_id);
                if (!user || !user.enabled || (user.role && user.role !== 'salesperson')) {
                    fail('Unknown or disabled salesperson.', 403);
                }
                const old = db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(s.session_id);
                if (old && (old.user_id !== s.user_id || old.device_id !== s.device_id
                    || old.started_at !== s.started_at)) fail('Session identity conflict.', 409);
                if (old && old.revision === s.revision
                    && (old.ended_at !== s.ended_at || old.foreground_duration_ms !== s.foreground_duration_ms)) {
                    fail('Same session revision has different data.', 409);
                }
                if (old && s.revision > old.revision
                    && (s.foreground_duration_ms < old.foreground_duration_ms
                        || (old.ended_at !== null && old.ended_at !== s.ended_at))) {
                    fail('Session duration decreased or a closed session was changed.', 409);
                }
                db.prepare(`INSERT INTO sessions (
          session_id, user_id, device_id, country, subsidiary, started_at, ended_at,
          foreground_duration_ms, revision, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          ended_at=excluded.ended_at, foreground_duration_ms=excluded.foreground_duration_ms,
          revision=excluded.revision, received_at=excluded.received_at
        WHERE excluded.revision > sessions.revision`).run(
                    s.session_id, s.user_id, s.device_id, user.country, user.subsidiary,
                    s.started_at, s.ended_at, s.foreground_duration_ms, s.revision, receivedAt
                );
                // Acknowledge precisely the submitted snapshot, even if a newer revision exists.
                sessions.push({ session_id: s.session_id, revision: s.revision });
            }

            const eventIds = new Set();
            for (const raw of body.events) {
                if (!raw || typeof raw !== 'object') fail('Invalid activity.');
                const e = {
                    event_id: raw.event_id, session_id: raw.session_id, event_type: raw.event_type,
                    feature: raw.feature, product_id: raw.product_id ?? null,
                    occurred_at: raw.occurred_at, duration_ms: raw.duration_ms ?? 0,
                    details_json: detailsFor(raw),
                };
                if (![e.event_id, e.session_id, e.feature].every(text)
                    || !eventTypes.has(e.event_type) || !time(e.occurred_at)
                    || (e.product_id !== null && !text(e.product_id)) || !integer(e.duration_ms)
                    || (e.event_type !== 'feature_duration' && e.duration_ms !== 0)
                    || eventIds.has(e.event_id) || !sessionIds.has(e.session_id)) {
                    fail('Invalid activity, duplicate ID or missing session in batch.');
                }
                eventIds.add(e.event_id);
                const session = db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(e.session_id);
                const occurred = Date.parse(e.occurred_at);
                if (occurred < Date.parse(session.started_at)
                    || (session.ended_at !== null && occurred > Date.parse(session.ended_at))
                    || e.duration_ms > occurred - Date.parse(session.started_at)) {
                    fail('Activity time or duration is outside its session.');
                }
                const old = db.prepare('SELECT * FROM usage_events WHERE event_id = ?').get(e.event_id);
                if (old && !Object.keys(e).every((key) => e[key] === old[key])) {
                    fail('Activity ID was reused with different content.', 409);
                }
                if (!old) {
                    db.prepare(`INSERT INTO usage_events (
            event_id, session_id, event_type, feature, product_id,
            occurred_at, duration_ms, details_json, received_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
                        e.event_id, e.session_id, e.event_type, e.feature, e.product_id,
                        e.occurred_at, e.duration_ms, e.details_json, receivedAt
                    );
                }
            }
            const response = {
                status: 'ok', batch_id: body.batch_id, received_at: receivedAt,
                acknowledged_sessions: sessions, acknowledged_event_ids: [...eventIds],
            };
            db.prepare(`INSERT INTO sync_batches
        (batch_id, device_id, payload_sha256, received_at, response_json)
        VALUES (?, ?, ?, ?, ?)`).run(body.batch_id, body.device_id, hash,
                receivedAt, JSON.stringify(response));
            db.exec('COMMIT');
            return response;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    };
}
