import { resolvePeriod, buildBuckets, PERIODS, DEFAULT_PERIOD } from './periods.js';
import { NotFoundError } from './validation.js';

// Backend-side aggregation only. Every query is parameterised. Events always
// belong to exactly one session and sessions to one user, so the joins below
// (event -> session -> eligible user) never multiply totals; session totals
// are computed from sessions alone, never from a session/event join.

export const FEATURES = [
  { key: 'view_3d', label: '3D View' },
  { key: 'configuration', label: 'Configuration' },
  { key: 'hotspot', label: 'Hotspot' },
  { key: 'ar', label: 'AR' },
];

export const DEFINITIONS = {
  total_salespersons: 'Enabled user accounts with role "salesperson" in the selected country/subsidiary. Admin accounts are stored separately and never counted.',
  active_salespersons: 'Salespersons with at least one synced session that started in the period.',
  inactive_salespersons: 'Salespersons in scope with no synced session started in the period, including people who have never used the app.',
  adoption: 'Active salespersons ÷ total salespersons in the same scope × 100.',
  sessions: 'Distinct synced sessions that started in the period. Checkpoints and revisions update one session; they are not new sessions.',
  foreground_usage: 'Sum of foreground_duration_ms for sessions that started in the period. Background time is excluded. Each session counts wholly in the period it started, because foreground time per interval is not stored.',
  average_usage_per_user: 'Total foreground usage ÷ total eligible salespersons in scope.',
  average_usage_per_active: 'Total foreground usage ÷ active salespersons.',
  average_session_duration: 'Total foreground usage ÷ sessions.',
  feature_opens: 'feature_opened events (3D View, Configuration, AR) plus hotspot_opened events (Hotspot), by occurrence time. Each open is recorded as exactly one of these events.',
  feature_duration: 'Sum of foreground feature_duration segments, attributed by each segment\'s recorded end time (segments are written about every 10 seconds).',
  pdf_exports: 'Successful pdf_exported records, de-duplicated by export ID. Cancelled or failed exports are never recorded.',
  product_views: 'product_view events by occurrence time. Opening a feature does not add a product view.',
  product_engagement: 'Products ranked by total tracked feature duration. This is an engagement measure, not sales, revenue or confirmed pitches.',
  last_activity: 'Latest synced session start or activity time for the salesperson (all time).',
  last_login: 'Latest server-confirmed online sign-in for the salesperson. Reopening an offline session does not update last login.',
  scope: 'Country and subsidiary filters use each salesperson\'s current profile assignment.',
  freshness: 'Data reflects records the backend has received. Activity still pending on phones appears after it syncs.',
};

function bindFor(sql, params) {
  const bound = {};
  for (const [key, value] of Object.entries(params)) {
    if (new RegExp(`\\$${key}\\b`).test(sql)) bound[key] = value === undefined ? null : value;
  }
  return bound;
}

const ELIGIBLE = `eligible AS (
  SELECT user_id, name, country, subsidiary, enabled FROM users
  WHERE role = 'salesperson'
    AND (($user_id IS NULL AND enabled = 1) OR user_id = $user_id)
    AND ($country IS NULL OR country = $country)
    AND ($subsidiary IS NULL OR subsidiary = $subsidiary))`;

const PERIOD_SESSIONS = `ps AS (
  SELECT s.session_id, s.user_id, s.started_at, s.foreground_duration_ms
  FROM sessions s JOIN eligible e ON e.user_id = s.user_id
  WHERE s.started_at >= $start AND s.started_at < $end)`;

const json = (field) => `CASE WHEN json_valid(ev.details_json) THEN json_extract(ev.details_json, '$.${field}') END`;
const PERIOD_EVENTS = `pe AS (
  SELECT ev.event_id, ev.event_type, ev.feature, ev.product_id, ev.occurred_at, ev.duration_ms, s.user_id,
    ${json('hotspot_id')} AS hotspot_id,
    ${json('accessory_id')} AS accessory_id,
    ${json('action')} AS action,
    ${json('export_id')} AS export_id
  FROM usage_events ev
  JOIN sessions s ON s.session_id = ev.session_id
  JOIN eligible e ON e.user_id = s.user_id
  WHERE ev.occurred_at >= $start AND ev.occurred_at < $end)`;

const PDF_COUNT = `COUNT(DISTINCT CASE WHEN event_type = 'pdf_exported' THEN COALESCE(export_id, event_id) END)`;

const ratio = (numerator, denominator) => (denominator > 0 ? Math.round(numerator / denominator) : null);
const percent = (numerator, denominator) => (denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null);
const humanize = (id) => {
  const text = String(id).replace(/[-_]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : String(id);
};

export function createAnalyticsService(db, { timezone, now = () => Date.now() }) {
  const all = (sql, params) => db.prepare(sql).all(bindFor(sql, params));
  const get = (sql, params) => db.prepare(sql).get(bindFor(sql, params));

  function context(scope, userId = null) {
    const period = resolvePeriod(scope.period, now(), timezone);
    const params = {
      country: userId ? null : scope.country, subsidiary: userId ? null : scope.subsidiary,
      start: period.start, end: period.end, user_id: userId,
    };
    return { period, params };
  }

  function hasBatchTable() {
    return Boolean(db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'sync_batches'").get());
  }

  function freshness(scope) {
    const params = { country: scope.country, subsidiary: scope.subsidiary, user_id: null };
    const row = get(`WITH ${ELIGIBLE}
      SELECT
        (SELECT MAX(s.received_at) FROM sessions s JOIN eligible e ON e.user_id = s.user_id) AS session_received,
        (SELECT MAX(ev.received_at) FROM usage_events ev JOIN sessions s ON s.session_id = ev.session_id
           JOIN eligible e ON e.user_id = s.user_id) AS event_received,
        (SELECT MAX(s.started_at) FROM sessions s JOIN eligible e ON e.user_id = s.user_id) AS session_started,
        (SELECT MAX(ev.occurred_at) FROM usage_events ev JOIN sessions s ON s.session_id = ev.session_id
           JOIN eligible e ON e.user_id = s.user_id) AS event_occurred,
        (SELECT COUNT(*) FROM sessions s JOIN users u ON u.user_id = s.user_id
           WHERE u.role = 'salesperson') AS all_sessions`, params);
    const batch = hasBatchTable()
      ? db.prepare('SELECT MAX(received_at) AS received FROM sync_batches').get().received : null;
    const latest = (a, b) => (!a ? b ?? null : !b ? a : a > b ? a : b);
    return {
      // Latest upload batch the backend accepted from any device.
      latest_batch_received_at: batch ?? null,
      // Latest time the backend received data for salespersons in this scope.
      latest_data_received_at: latest(row.session_received, row.event_received),
      // Latest activity occurrence time (phone clock) in this scope.
      latest_activity_at: latest(row.session_started, row.event_occurred),
      has_synced_data: row.all_sessions > 0,
    };
  }

  function envelope(data, scope, period, { definitions = false, filters = {} } = {}) {
    const { start_ms, end_ms, start_civil, ...periodMeta } = period;
    return {
      status: 'ok',
      data,
      meta: {
        filters: { period: scope.period, country: scope.country, subsidiary: scope.subsidiary, ...filters },
        period: periodMeta,
        timezone,
        generated_at: new Date(now()).toISOString(),
        freshness: freshness(scope),
        ...(definitions ? { definitions: DEFINITIONS } : {}),
      },
    };
  }

  function sessionSummary(params) {
    const row = get(`WITH ${ELIGIBLE}, ${PERIOD_SESSIONS}
      SELECT
        (SELECT COUNT(*) FROM eligible) AS total,
        (SELECT COUNT(DISTINCT user_id) FROM ps) AS active,
        (SELECT COUNT(*) FROM ps) AS sessions,
        (SELECT COALESCE(SUM(foreground_duration_ms), 0) FROM ps) AS foreground_ms`, params);
    return {
      total_salespersons: row.total,
      active_salespersons: row.active,
      inactive_salespersons: row.total - row.active,
      adoption_percent: percent(row.active, row.total),
      sessions: row.sessions,
      foreground_ms: row.foreground_ms,
      average_usage_per_user_ms: ratio(row.foreground_ms, row.total),
      average_usage_per_active_ms: ratio(row.foreground_ms, row.active),
      average_session_ms: ratio(row.foreground_ms, row.sessions),
    };
  }

  function activityTotals(params) {
    const row = get(`WITH ${ELIGIBLE}, ${PERIOD_EVENTS}
      SELECT
        COALESCE(SUM(event_type = 'product_view'), 0) AS product_views,
        ${PDF_COUNT} AS pdf_exports,
        COALESCE(SUM(event_type = 'configuration_changed'), 0) AS changes,
        COALESCE(SUM(event_type = 'configuration_changed' AND action = 'add'), 0) AS adds,
        COALESCE(SUM(event_type = 'configuration_changed' AND action = 'remove'), 0) AS removes
      FROM pe`, params);
    return row;
  }

  function featureUsage(params) {
    const rows = all(`WITH ${ELIGIBLE}, ${PERIOD_EVENTS}
      SELECT feature,
        COALESCE(SUM(event_type IN ('feature_opened', 'hotspot_opened')), 0) AS opens,
        COALESCE(SUM(CASE WHEN event_type = 'feature_duration' THEN duration_ms ELSE 0 END), 0) AS duration_ms,
        COUNT(DISTINCT CASE WHEN event_type IN ('feature_opened', 'hotspot_opened') THEN user_id END) AS salespersons
      FROM pe WHERE feature IN ('view_3d', 'configuration', 'hotspot', 'ar')
      GROUP BY feature`, params);
    const byKey = new Map(rows.map((r) => [r.feature, r]));
    return FEATURES.map(({ key, label }) => ({
      key, label,
      opens: byKey.get(key)?.opens ?? 0,
      duration_ms: byKey.get(key)?.duration_ms ?? 0,
      salespersons: byKey.get(key)?.salespersons ?? 0,
    }));
  }

  function hotspots(params) {
    return all(`WITH ${ELIGIBLE}, ${PERIOD_EVENTS}
      SELECT hotspot_id,
        COALESCE(SUM(event_type = 'hotspot_opened'), 0) AS opens,
        COALESCE(SUM(CASE WHEN event_type = 'feature_duration' THEN duration_ms ELSE 0 END), 0) AS duration_ms
      FROM pe WHERE feature = 'hotspot'
      GROUP BY hotspot_id ORDER BY duration_ms DESC, opens DESC LIMIT 20`, params)
      .map((r) => ({
        id: r.hotspot_id ?? null,
        label: r.hotspot_id ? humanize(r.hotspot_id) : 'Unspecified hotspot',
        opens: r.opens, duration_ms: r.duration_ms,
      }));
  }

  function accessories(params) {
    return all(`WITH ${ELIGIBLE}, ${PERIOD_EVENTS}
      SELECT accessory_id,
        COUNT(*) AS changes,
        COALESCE(SUM(action = 'add'), 0) AS adds,
        COALESCE(SUM(action = 'remove'), 0) AS removes
      FROM pe WHERE event_type = 'configuration_changed'
      GROUP BY accessory_id ORDER BY changes DESC, accessory_id LIMIT 20`, params)
      .map((r) => ({
        id: r.accessory_id ?? null, label: r.accessory_id ?? 'Unspecified accessory',
        changes: r.changes, adds: r.adds, removes: r.removes,
      }));
  }

  const PRODUCT_SORTS = {
    engagement: ['feature_ms', 'views'],
    views: ['views', 'feature_ms'],
    pdf_exports: ['pdf_exports', 'feature_ms'],
    opens: ['total_opens', 'feature_ms'],
  };
  function productRows(params, { sort = 'engagement', direction = 'desc', limit = 50 } = {}) {
    const dir = direction === 'asc' ? 'ASC' : 'DESC';
    const order = PRODUCT_SORTS[sort].map((column) => `${column} ${dir}`).join(', ');
    const base = `WITH ${ELIGIBLE}, ${PERIOD_EVENTS},
      products AS (
        SELECT product_id,
          COALESCE(SUM(event_type = 'product_view'), 0) AS views,
          COALESCE(SUM(CASE WHEN event_type = 'feature_duration' THEN duration_ms ELSE 0 END), 0) AS feature_ms,
          COALESCE(SUM(event_type = 'feature_opened' AND feature = 'view_3d'), 0) AS opens_view_3d,
          COALESCE(SUM(event_type = 'feature_opened' AND feature = 'configuration'), 0) AS opens_configuration,
          COALESCE(SUM(event_type = 'hotspot_opened'), 0) AS opens_hotspot,
          COALESCE(SUM(event_type = 'feature_opened' AND feature = 'ar'), 0) AS opens_ar,
          COALESCE(SUM(event_type IN ('feature_opened', 'hotspot_opened')), 0) AS total_opens,
          ${PDF_COUNT} AS pdf_exports,
          COALESCE(SUM(event_type = 'configuration_changed'), 0) AS configuration_changes,
          COUNT(DISTINCT user_id) AS salespersons
        FROM pe WHERE product_id IS NOT NULL GROUP BY product_id)`;
    const items = all(`${base} SELECT * FROM products ORDER BY ${order}, product_id ASC LIMIT $limit`,
      { ...params, limit }).map((r) => ({
      product_id: r.product_id,
      name: null, // No product catalogue exists on the backend yet.
      views: r.views, feature_ms: r.feature_ms,
      opens: { view_3d: r.opens_view_3d, configuration: r.opens_configuration, hotspot: r.opens_hotspot, ar: r.opens_ar },
      total_opens: r.total_opens, pdf_exports: r.pdf_exports,
      configuration_changes: r.configuration_changes, salespersons: r.salespersons,
    }));
    const total = get(`${base} SELECT COUNT(*) AS count FROM products`, params).count;
    return { items, total };
  }

  function lastActivity(params) {
    return get(`WITH ${ELIGIBLE}
      SELECT MAX(
        COALESCE((SELECT MAX(s.started_at) FROM sessions s JOIN eligible e ON e.user_id = s.user_id), ''),
        COALESCE((SELECT MAX(ev.occurred_at) FROM usage_events ev JOIN sessions s ON s.session_id = ev.session_id
          JOIN eligible e ON e.user_id = s.user_id), '')) AS last_activity_at`, params).last_activity_at || null;
  }

  function overview(scope) {
    const { period, params } = context(scope);
    const summary = sessionSummary(params);
    const totals = activityTotals(params);
    return envelope({
      summary: { ...summary, pdf_exports: totals.pdf_exports, product_views: totals.product_views },
      features: featureUsage(params),
      configuration: {
        changes: totals.changes, adds: totals.adds, removes: totals.removes, accessories: accessories(params),
      },
      hotspots: hotspots(params),
    }, scope, period, { definitions: true });
  }

  function trend(query) {
    const { period, params } = context(query);
    const buckets = buildBuckets(period, query.granularity);
    const rows = all(`WITH b AS (
        SELECT CAST(key AS INTEGER) AS idx,
          json_extract(value, '$.key') AS bucket_key,
          json_extract(value, '$.start') AS b_start,
          json_extract(value, '$.end') AS b_end
        FROM json_each($buckets)),
      ${ELIGIBLE}, ${PERIOD_SESSIONS}, ${PERIOD_EVENTS}
      SELECT b.idx,
        (SELECT COUNT(*) FROM ps WHERE ps.started_at >= b.b_start AND ps.started_at < b.b_end) AS sessions,
        (SELECT COALESCE(SUM(foreground_duration_ms), 0) FROM ps
          WHERE ps.started_at >= b.b_start AND ps.started_at < b.b_end) AS foreground_ms,
        (SELECT COUNT(DISTINCT user_id) FROM ps
          WHERE ps.started_at >= b.b_start AND ps.started_at < b.b_end) AS active_salespersons,
        (SELECT COALESCE(SUM(duration_ms), 0) FROM pe WHERE event_type = 'feature_duration'
          AND pe.occurred_at >= b.b_start AND pe.occurred_at < b.b_end) AS feature_ms,
        (SELECT ${PDF_COUNT} FROM pe
          WHERE pe.occurred_at >= b.b_start AND pe.occurred_at < b.b_end) AS pdf_exports,
        (SELECT COUNT(*) FROM pe WHERE event_type = 'product_view'
          AND pe.occurred_at >= b.b_start AND pe.occurred_at < b.b_end) AS product_views
      FROM b ORDER BY b.idx`, { ...params, buckets: JSON.stringify(buckets) });
    const byIndex = new Map(rows.map((r) => [r.idx, r]));
    // Every bucket is present; empty buckets are real zeros from the query.
    const points = buckets.map((bucket, index) => {
      const r = byIndex.get(index) ?? {};
      return {
        ...bucket,
        sessions: r.sessions ?? 0, foreground_ms: r.foreground_ms ?? 0,
        active_salespersons: r.active_salespersons ?? 0, feature_ms: r.feature_ms ?? 0,
        pdf_exports: r.pdf_exports ?? 0, product_views: r.product_views ?? 0,
      };
    });
    return envelope({ granularity: query.granularity, points }, query, period,
      { filters: { granularity: query.granularity } });
  }

  function breakdown(scope) {
    const { period, params } = context(scope);
    const rows = all(`WITH ${ELIGIBLE},
      ua AS (SELECT s.user_id, COUNT(*) AS sessions, SUM(s.foreground_duration_ms) AS foreground_ms
        FROM sessions s JOIN eligible e ON e.user_id = s.user_id
        WHERE s.started_at >= $start AND s.started_at < $end GROUP BY s.user_id)
      SELECT e.country, e.subsidiary, COUNT(*) AS total_users, COUNT(ua.user_id) AS active_users,
        COALESCE(SUM(ua.sessions), 0) AS sessions, COALESCE(SUM(ua.foreground_ms), 0) AS foreground_ms
      FROM eligible e LEFT JOIN ua ON ua.user_id = e.user_id
      GROUP BY e.country, e.subsidiary`, params);
    const rank = (a, b) => b.foreground_ms - a.foreground_ms || (b.adoption_percent ?? -1) - (a.adoption_percent ?? -1)
      || String(a.label).localeCompare(String(b.label));
    const subsidiaries = rows.map((r) => ({
      country: r.country, subsidiary: r.subsidiary, label: r.subsidiary,
      total_users: r.total_users, active_users: r.active_users, sessions: r.sessions,
      foreground_ms: r.foreground_ms, adoption_percent: percent(r.active_users, r.total_users),
    })).sort(rank);
    const countries = new Map();
    for (const r of subsidiaries) {
      const c = countries.get(r.country) ?? {
        country: r.country, label: r.country, total_users: 0, active_users: 0, sessions: 0, foreground_ms: 0,
      };
      c.total_users += r.total_users; c.active_users += r.active_users;
      c.sessions += r.sessions; c.foreground_ms += r.foreground_ms;
      countries.set(r.country, c);
    }
    return envelope({
      countries: [...countries.values()]
        .map((c) => ({ ...c, adoption_percent: percent(c.active_users, c.total_users) })).sort(rank),
      subsidiaries,
    }, scope, period);
  }

  const SALES_SORTS = {
    usage: 'foreground_ms DESC, sessions DESC, name COLLATE NOCASE ASC, user_id ASC',
    sessions: 'sessions DESC, foreground_ms DESC, name COLLATE NOCASE ASC, user_id ASC',
    last_activity: 'last_activity_at IS NULL ASC, last_activity_at DESC, name COLLATE NOCASE ASC, user_id ASC',
    name: 'name COLLATE NOCASE ASC, user_id ASC',
  };
  function salespersons(query) {
    const { period, params } = context(query);
    const like = query.search ? `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const base = `WITH ${ELIGIBLE},
      ua AS (SELECT s.user_id, COUNT(*) AS sessions, SUM(s.foreground_duration_ms) AS foreground_ms
        FROM sessions s JOIN eligible e ON e.user_id = s.user_id
        WHERE s.started_at >= $start AND s.started_at < $end GROUP BY s.user_id),
      ls AS (SELECT s.user_id, MAX(s.started_at) AS v
        FROM sessions s JOIN eligible e ON e.user_id = s.user_id GROUP BY s.user_id),
      le AS (SELECT s.user_id, MAX(ev.occurred_at) AS v
        FROM usage_events ev JOIN sessions s ON s.session_id = ev.session_id
        JOIN eligible e ON e.user_id = s.user_id GROUP BY s.user_id),
      rows AS (
        SELECT e.user_id, e.name, e.country, e.subsidiary, u.last_login_at,
          COALESCE(ua.sessions, 0) AS sessions, COALESCE(ua.foreground_ms, 0) AS foreground_ms,
          CASE WHEN ua.user_id IS NULL THEN 0 ELSE 1 END AS is_active,
          CASE WHEN ls.v IS NULL THEN le.v WHEN le.v IS NULL THEN ls.v
               WHEN le.v > ls.v THEN le.v ELSE ls.v END AS last_activity_at
        FROM eligible e
        JOIN users u ON u.user_id = e.user_id
        LEFT JOIN ua ON ua.user_id = e.user_id
        LEFT JOIN ls ON ls.user_id = e.user_id
        LEFT JOIN le ON le.user_id = e.user_id
        WHERE $like IS NULL OR e.name LIKE $like ESCAPE '\\' OR e.user_id LIKE $like ESCAPE '\\')`;
    const all_params = { ...params, like };
    const counts = get(`${base} SELECT COUNT(*) AS total, COALESCE(SUM(is_active), 0) AS active FROM rows`, all_params);
    const statusFilter = query.status === 'active' ? 'WHERE is_active = 1'
      : query.status === 'inactive' ? 'WHERE is_active = 0' : '';
    const matching = query.status === 'active' ? counts.active
      : query.status === 'inactive' ? counts.total - counts.active : counts.total;
    const items = all(`${base} SELECT * FROM rows ${statusFilter}
      ORDER BY ${SALES_SORTS[query.sort]} LIMIT $limit OFFSET $offset`,
    { ...all_params, limit: query.pageSize, offset: (query.page - 1) * query.pageSize })
      .map((r) => ({
        user_id: r.user_id, name: r.name, country: r.country, subsidiary: r.subsidiary,
        status: r.is_active ? 'active' : 'inactive', sessions: r.sessions, foreground_ms: r.foreground_ms,
        last_activity_at: r.last_activity_at ?? null,
        last_login_at: r.last_login_at ?? null,
      }));
    return envelope({
      items,
      counts: { all: counts.total, active: counts.active, inactive: counts.total - counts.active },
      page: query.page, page_size: query.pageSize, total_items: matching,
      total_pages: Math.max(1, Math.ceil(matching / query.pageSize)),
    }, query, period, {
      filters: { status: query.status, sort: query.sort, search: query.search, page: query.page, page_size: query.pageSize },
    });
  }

  function salespersonDetail(userId, scope) {
    const user = db.prepare('SELECT user_id, name, country, subsidiary, enabled, role, last_login_at FROM users WHERE user_id = ?').get(userId);
    if (!user || user.role !== 'salesperson') throw new NotFoundError('Salesperson not found.');
    const { period, params } = context(scope, userId);
    const summary = sessionSummary(params);
    const totals = activityTotals(params);
    const matchesFilters = (!scope.country || scope.country === user.country)
      && (!scope.subsidiary || scope.subsidiary === user.subsidiary);
    return envelope({
      salesperson: {
        user_id: user.user_id, name: user.name, country: user.country, subsidiary: user.subsidiary,
        enabled: user.enabled === 1, matches_filters: matchesFilters,
      },
      status: summary.sessions > 0 ? 'active' : 'inactive',
      summary: {
        sessions: summary.sessions, foreground_ms: summary.foreground_ms,
        average_session_ms: summary.average_session_ms,
        pdf_exports: totals.pdf_exports, product_views: totals.product_views,
      },
      last_activity_at: lastActivity(params),
      // Real server-confirmed online sign-in timestamp; never substituted with session activity.
      last_login: user.last_login_at
        ? { available: true, at: user.last_login_at }
        : { available: false, at: null },
      features: featureUsage(params),
      configuration: {
        changes: totals.changes, adds: totals.adds, removes: totals.removes, accessories: accessories(params),
      },
      hotspots: hotspots(params),
      products: productRows(params, { sort: 'engagement', limit: 10 }),
    }, scope, period, { definitions: true });
  }

  function products(query) {
    const { period, params } = context(query);
    return envelope(productRows(params, query), query, period, {
      filters: { sort: query.sort, direction: query.direction, limit: query.limit },
    });
  }

  function filterOptions() {
    const rows = db.prepare(`SELECT country, subsidiary, COUNT(*) AS salespersons FROM users
      WHERE enabled = 1 AND role = 'salesperson'
      GROUP BY country, subsidiary ORDER BY country COLLATE NOCASE, subsidiary COLLATE NOCASE`).all();
    const countries = new Map();
    for (const r of rows) {
      const c = countries.get(r.country) ?? { value: r.country, label: r.country, salespersons: 0, subsidiaries: [] };
      c.salespersons += r.salespersons;
      c.subsidiaries.push({ value: r.subsidiary, label: r.subsidiary, salespersons: r.salespersons });
      countries.set(r.country, c);
    }
    const scope = { period: DEFAULT_PERIOD, country: null, subsidiary: null };
    const period = resolvePeriod(DEFAULT_PERIOD, now(), timezone);
    return envelope({
      periods: Object.entries(PERIODS).map(([value, p]) => ({
        value, label: p.label, granularities: p.granularities, default_granularity: p.defaultGranularity,
      })),
      default_period: DEFAULT_PERIOD,
      countries: [...countries.values()],
      subsidiaries: rows.map((r) => ({ value: r.subsidiary, label: r.subsidiary, country: r.country, salespersons: r.salespersons })),
    }, scope, period, { definitions: true });
  }

  function countryDetail(countryName, scope) {
    const exists = db.prepare(
      "SELECT 1 AS found FROM users WHERE role = 'salesperson' AND enabled = 1 AND country = ? LIMIT 1"
    ).get(countryName);
    if (!exists) throw new NotFoundError('Country not found.');
    const countryScope = { ...scope, country: countryName, subsidiary: null };
    const { period, params } = context(countryScope);
    const summary = sessionSummary(params);
    const totals = activityTotals(params);
    const people = salespersons({
      ...countryScope, status: 'all', sort: 'usage', search: null, page: 1, pageSize: 50,
    }).data.items;
    return envelope({
      country: countryName,
      summary: { ...summary, pdf_exports: totals.pdf_exports, product_views: totals.product_views },
      features: featureUsage(params),
      salespersons: people,
    }, countryScope, period, { definitions: true });
  }

  return { overview, trend, breakdown, salespersons, salespersonDetail, countryDetail, products, filterOptions };
}
