import { resolvePeriod, buildBuckets, PERIODS, DEFAULT_PERIOD } from './periods.js';
import { NotFoundError } from './validation.js';

// Backend-side aggregation directly over the simplified 4-table schema
// (accounts + daily_usage). Every query reads at most 1 row per salesperson
// per calendar day, eliminating multi-table event joins and row multiplication.

export const FEATURES = [
  { key: 'view_3d', label: '3D View' },
  { key: 'configuration', label: 'Configuration' },
  { key: 'hotspot', label: 'Hotspot' },
  { key: 'ar', label: 'AR' },
];

export const DEFINITIONS = {
  total_salespersons: 'Enabled accounts with role "salesperson" in the selected country/subsidiary. Admin accounts are excluded.',
  active_salespersons: 'Salespersons with at least one synced session in the selected period.',
  inactive_salespersons: 'Salespersons in scope with no synced session in the selected period.',
  adoption: 'Active salespersons ÷ total salespersons in the same scope × 100.',
  sessions: 'Distinct synced sessions started in the period, summed across daily_usage rows.',
  foreground_usage: 'Sum of foreground_ms across daily_usage rows in the period. Background time is excluded.',
  average_usage_per_user: 'Total foreground usage ÷ total eligible salespersons in scope.',
  average_usage_per_active: 'Total foreground usage ÷ active salespersons.',
  average_session_duration: 'Total foreground usage ÷ sessions.',
  feature_opens: 'Total opens for 3D View, Configuration, Hotspot, and AR summed across daily_usage rows.',
  feature_duration: 'Total foreground feature duration summed across daily_usage rows.',
  pdf_exports: 'Successful pdf_exported records, de-duplicated by export ID.',
  product_views: 'Distinct product_view counts summed across daily_usage rows.',
  product_engagement: 'Products ranked by total tracked feature duration.',
  last_activity: 'Latest synced activity timestamp for the salesperson (all time).',
  last_login: 'Latest server-confirmed online sign-in for the salesperson.',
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
  SELECT user_id, name, country, subsidiary, enabled, last_login_at FROM accounts
  WHERE role = 'salesperson'
    AND (($user_id IS NULL AND enabled = 1) OR user_id = $user_id)
    AND ($country IS NULL OR country = $country)
    AND ($subsidiary IS NULL OR subsidiary = $subsidiary))`;

const PERIOD_DAYS = `pd AS (
  SELECT d.*
  FROM daily_usage d
  JOIN eligible e ON e.user_id = d.user_id
  WHERE d.date >= $start_date AND d.date <= $end_date)`;

const ratio = (numerator, denominator) => (denominator > 0 ? Math.round(numerator / denominator) : null);
const percent = (numerator, denominator) => (denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null);
const humanize = (id) => {
  const text = String(id).replace(/[-_]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : String(id);
};

function parseJsonSafe(raw) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function createAnalyticsService(db, { timezone, now = () => Date.now() }) {
  const all = (sql, params) => db.prepare(sql).all(bindFor(sql, params));
  const get = (sql, params) => db.prepare(sql).get(bindFor(sql, params));

  function context(scope, userId = null) {
    const period = resolvePeriod(scope.period, now(), timezone);
    const params = {
      country: userId ? null : scope.country,
      subsidiary: userId ? null : scope.subsidiary,
      start_date: period.start_date,
      end_date: period.end_date_inclusive,
      user_id: userId,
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
        (SELECT MAX(d.updated_at) FROM daily_usage d JOIN eligible e ON e.user_id = d.user_id) AS data_received,
        (SELECT MAX(d.last_activity_at) FROM daily_usage d JOIN eligible e ON e.user_id = d.user_id) AS last_activity,
        (SELECT COALESCE(SUM(d.sessions_count), 0) FROM daily_usage d
           JOIN accounts a ON a.user_id = d.user_id WHERE a.role = 'salesperson') AS all_sessions`, params);
    const batch = hasBatchTable()
      ? db.prepare('SELECT MAX(received_at) AS received FROM sync_batches').get().received : null;
    return {
      latest_batch_received_at: batch ?? null,
      latest_data_received_at: row.data_received ?? null,
      latest_activity_at: row.last_activity ?? null,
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

  function periodAggregates(params) {
    const row = get(`WITH ${ELIGIBLE}, ${PERIOD_DAYS}
      SELECT
        (SELECT COUNT(*) FROM eligible) AS total,
        (SELECT COUNT(DISTINCT user_id) FROM pd WHERE sessions_count > 0) AS active,
        COALESCE(SUM(sessions_count), 0) AS sessions,
        COALESCE(SUM(foreground_ms), 0) AS foreground_ms,
        COALESCE(SUM(view_3d_ms), 0) AS view_3d_ms,
        COALESCE(SUM(view_3d_opens), 0) AS view_3d_opens,
        COUNT(DISTINCT CASE WHEN view_3d_opens > 0 THEN user_id END) AS view_3d_users,
        COALESCE(SUM(config_ms), 0) AS config_ms,
        COALESCE(SUM(config_opens), 0) AS config_opens,
        COUNT(DISTINCT CASE WHEN config_opens > 0 THEN user_id END) AS config_users,
        COALESCE(SUM(config_changes), 0) AS config_changes,
        COALESCE(SUM(config_adds), 0) AS config_adds,
        COALESCE(SUM(config_removes), 0) AS config_removes,
        COALESCE(SUM(hotspot_ms), 0) AS hotspot_ms,
        COALESCE(SUM(hotspot_opens), 0) AS hotspot_opens,
        COUNT(DISTINCT CASE WHEN hotspot_opens > 0 THEN user_id END) AS hotspot_users,
        COALESCE(SUM(ar_ms), 0) AS ar_ms,
        COALESCE(SUM(ar_opens), 0) AS ar_opens,
        COUNT(DISTINCT CASE WHEN ar_opens > 0 THEN user_id END) AS ar_users,
        COALESCE(SUM(pdf_exports), 0) AS pdf_exports,
        COALESCE(SUM(product_views), 0) AS product_views
      FROM pd`, params);

    const summary = {
      total_salespersons: row.total,
      active_salespersons: row.active,
      inactive_salespersons: row.total - row.active,
      adoption_percent: percent(row.active, row.total),
      sessions: row.sessions,
      foreground_ms: row.foreground_ms,
      average_usage_per_user_ms: ratio(row.foreground_ms, row.total),
      average_usage_per_active_ms: ratio(row.foreground_ms, row.active),
      average_session_ms: ratio(row.foreground_ms, row.sessions),
      pdf_exports: row.pdf_exports,
      product_views: row.product_views,
    };

    const features = [
      { key: 'view_3d', label: '3D View', opens: row.view_3d_opens, duration_ms: row.view_3d_ms, salespersons: row.view_3d_users },
      { key: 'configuration', label: 'Configuration', opens: row.config_opens, duration_ms: row.config_ms, salespersons: row.config_users },
      { key: 'hotspot', label: 'Hotspot', opens: row.hotspot_opens, duration_ms: row.hotspot_ms, salespersons: row.hotspot_users },
      { key: 'ar', label: 'AR', opens: row.ar_opens, duration_ms: row.ar_ms, salespersons: row.ar_users },
    ];

    const configTotals = {
      changes: row.config_changes,
      adds: row.config_adds,
      removes: row.config_removes,
    };

    return { summary, features, configTotals };
  }

  function rollupJsonBreakdowns(params) {
    const rows = all(`WITH ${ELIGIBLE}, ${PERIOD_DAYS}
      SELECT user_id, products_json, accessories_json, hotspots_json FROM pd`, params);

    const productMap = new Map();
    const accessoryMap = new Map();
    const hotspotMap = new Map();

    for (const r of rows) {
      const products = parseJsonSafe(r.products_json);
      for (const [pid, stats] of Object.entries(products)) {
        let entry = productMap.get(pid);
        if (!entry) {
          entry = {
            product_id: pid,
            name: null,
            views: 0,
            feature_ms: 0,
            opens: { view_3d: 0, configuration: 0, hotspot: 0, ar: 0 },
            total_opens: 0,
            pdf_exports: 0,
            configuration_changes: 0,
            users: new Set(),
          };
          productMap.set(pid, entry);
        }
        entry.views += Number(stats.views ?? 0);
        entry.feature_ms += Number(stats.feature_ms ?? 0);
        const o = stats.opens ?? {};
        entry.opens.view_3d += Number(o.view_3d ?? 0);
        entry.opens.configuration += Number(o.configuration ?? 0);
        entry.opens.hotspot += Number(o.hotspot ?? 0);
        entry.opens.ar += Number(o.ar ?? 0);
        entry.total_opens = entry.opens.view_3d + entry.opens.configuration + entry.opens.hotspot + entry.opens.ar;
        entry.pdf_exports += Number(stats.pdf_exports ?? 0);
        entry.configuration_changes += Number(stats.configuration_changes ?? 0);
        entry.users.add(r.user_id);
      }

      const accessories = parseJsonSafe(r.accessories_json);
      for (const [aid, stats] of Object.entries(accessories)) {
        const key = aid === '__unspecified__' ? null : aid;
        const mapKey = key ?? '__unspecified__';
        let entry = accessoryMap.get(mapKey);
        if (!entry) {
          entry = { id: key, label: key ?? 'Unspecified accessory', changes: 0, adds: 0, removes: 0 };
          accessoryMap.set(mapKey, entry);
        }
        entry.changes += Number(stats.changes ?? 0);
        entry.adds += Number(stats.adds ?? 0);
        entry.removes += Number(stats.removes ?? 0);
      }

      const hotspots = parseJsonSafe(r.hotspots_json);
      for (const [hid, stats] of Object.entries(hotspots)) {
        const key = hid === '__unspecified__' ? null : hid;
        const mapKey = key ?? '__unspecified__';
        let entry = hotspotMap.get(mapKey);
        if (!entry) {
          entry = { id: key, label: key ? humanize(key) : 'Unspecified hotspot', opens: 0, duration_ms: 0 };
          hotspotMap.set(mapKey, entry);
        }
        entry.opens += Number(stats.opens ?? 0);
        entry.duration_ms += Number(stats.duration_ms ?? 0);
      }
    }

    const accessories = [...accessoryMap.values()]
      .sort((a, b) => b.changes - a.changes || String(a.id ?? '').localeCompare(String(b.id ?? '')))
      .slice(0, 20);
    const hotspots = [...hotspotMap.values()]
      .sort((a, b) => b.duration_ms - a.duration_ms || b.opens - a.opens)
      .slice(0, 20);

    return { productMap, accessories, hotspots };
  }

  function productRows(params, { sort = 'engagement', direction = 'desc', limit = 50 } = {}) {
    const { productMap } = rollupJsonBreakdowns(params);
    const allItems = [...productMap.values()].map(({ users, ...rest }) => ({
      ...rest,
      salespersons: users.size,
    }));
    const mult = direction === 'asc' ? 1 : -1;
    const keyPrimary = {
      engagement: (p) => p.feature_ms,
      views: (p) => p.views,
      pdf_exports: (p) => p.pdf_exports,
      opens: (p) => p.total_opens,
    }[sort] ?? ((p) => p.feature_ms);
    const keySecondary = sort === 'engagement' ? ((p) => p.views) : ((p) => p.feature_ms);

    allItems.sort((a, b) =>
      (keyPrimary(a) - keyPrimary(b)) * mult
      || (keySecondary(a) - keySecondary(b)) * mult
      || String(a.product_id).localeCompare(String(b.product_id))
    );
    return { items: allItems.slice(0, limit), total: allItems.length };
  }

  function overview(scope) {
    const { period, params } = context(scope);
    const { summary, features, configTotals } = periodAggregates(params);
    const { accessories, hotspots } = rollupJsonBreakdowns(params);
    return envelope({
      summary,
      features,
      configuration: { ...configTotals, accessories },
      hotspots,
    }, scope, period, { definitions: true });
  }

  function trend(query) {
    const { period, params } = context(query);
    const buckets = buildBuckets(period, query.granularity);
    const dayRows = all(`WITH ${ELIGIBLE}, ${PERIOD_DAYS}
      SELECT user_id, date, sessions_count, foreground_ms,
        (view_3d_ms + config_ms + hotspot_ms + ar_ms) AS feature_ms,
        pdf_exports, product_views
      FROM pd`, params);

    const points = buckets.map((bucket) => {
      let sessions = 0;
      let foreground_ms = 0;
      let feature_ms = 0;
      let pdf_exports = 0;
      let product_views = 0;
      const activeUsers = new Set();

      for (const r of dayRows) {
        if (r.date >= bucket.start_date && r.date <= bucket.end_date_inclusive) {
          sessions += r.sessions_count;
          foreground_ms += r.foreground_ms;
          feature_ms += r.feature_ms;
          pdf_exports += r.pdf_exports;
          product_views += r.product_views;
          if (r.sessions_count > 0) activeUsers.add(r.user_id);
        }
      }

      const { start_date, end_date_inclusive, ...publicBucket } = bucket;
      return {
        ...publicBucket,
        sessions,
        foreground_ms,
        active_salespersons: activeUsers.size,
        feature_ms,
        pdf_exports,
        product_views,
      };
    });

    return envelope({ granularity: query.granularity, points }, query, period,
      { filters: { granularity: query.granularity } });
  }

  function breakdown(scope) {
    const { period, params } = context(scope);
    const rows = all(`WITH ${ELIGIBLE},
      ua AS (
        SELECT d.user_id, SUM(d.sessions_count) AS sessions, SUM(d.foreground_ms) AS foreground_ms
        FROM daily_usage d JOIN eligible e ON e.user_id = d.user_id
        WHERE d.date >= $start_date AND d.date <= $end_date AND d.sessions_count > 0
        GROUP BY d.user_id
      )
      SELECT e.country, e.subsidiary, COUNT(*) AS total_users, COUNT(ua.user_id) AS active_users,
        COALESCE(SUM(ua.sessions), 0) AS sessions, COALESCE(SUM(ua.foreground_ms), 0) AS foreground_ms
      FROM eligible e LEFT JOIN ua ON ua.user_id = e.user_id
      GROUP BY e.country, e.subsidiary`, params);

    const rank = (a, b) => b.foreground_ms - a.foreground_ms
      || (b.adoption_percent ?? -1) - (a.adoption_percent ?? -1)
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
      c.total_users += r.total_users;
      c.active_users += r.active_users;
      c.sessions += r.sessions;
      c.foreground_ms += r.foreground_ms;
      countries.set(r.country, c);
    }

    return envelope({
      countries: [...countries.values()]
        .map((c) => ({ ...c, adoption_percent: percent(c.active_users, c.total_users) }))
        .sort(rank),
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
      ua AS (
        SELECT d.user_id, SUM(d.sessions_count) AS sessions, SUM(d.foreground_ms) AS foreground_ms
        FROM daily_usage d JOIN eligible e ON e.user_id = d.user_id
        WHERE d.date >= $start_date AND d.date <= $end_date AND d.sessions_count > 0
        GROUP BY d.user_id
      ),
      la AS (
        SELECT d.user_id, MAX(d.last_activity_at) AS last_activity_at
        FROM daily_usage d JOIN eligible e ON e.user_id = d.user_id
        GROUP BY d.user_id
      ),
      rows AS (
        SELECT e.user_id, e.name, e.country, e.subsidiary, e.last_login_at,
          COALESCE(ua.sessions, 0) AS sessions, COALESCE(ua.foreground_ms, 0) AS foreground_ms,
          CASE WHEN ua.user_id IS NULL THEN 0 ELSE 1 END AS is_active,
          la.last_activity_at
        FROM eligible e
        LEFT JOIN ua ON ua.user_id = e.user_id
        LEFT JOIN la ON la.user_id = e.user_id
        WHERE $like IS NULL OR e.name LIKE $like ESCAPE '\\' OR e.user_id LIKE $like ESCAPE '\\'
      )`;

    const allParams = { ...params, like };
    const counts = get(`${base} SELECT COUNT(*) AS total, COALESCE(SUM(is_active), 0) AS active FROM rows`, allParams);
    const statusFilter = query.status === 'active' ? 'WHERE is_active = 1'
      : query.status === 'inactive' ? 'WHERE is_active = 0' : '';
    const matching = query.status === 'active' ? counts.active
      : query.status === 'inactive' ? counts.total - counts.active : counts.total;

    const items = all(`${base} SELECT * FROM rows ${statusFilter}
      ORDER BY ${SALES_SORTS[query.sort]} LIMIT $limit OFFSET $offset`,
    { ...allParams, limit: query.pageSize, offset: (query.page - 1) * query.pageSize })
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
    const user = db.prepare('SELECT user_id, name, country, subsidiary, enabled, role, last_login_at FROM accounts WHERE user_id = ?').get(userId);
    if (!user || user.role !== 'salesperson') throw new NotFoundError('Salesperson not found.');
    const { period, params } = context(scope, userId);
    const { summary, features, configTotals } = periodAggregates(params);
    const { accessories, hotspots } = rollupJsonBreakdowns(params);
    const lastRow = db.prepare('SELECT MAX(last_activity_at) AS at FROM daily_usage WHERE user_id = ?').get(userId);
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
        pdf_exports: summary.pdf_exports, product_views: summary.product_views,
      },
      last_activity_at: lastRow?.at ?? null,
      last_login: user.last_login_at
        ? { available: true, at: user.last_login_at }
        : { available: false, at: null },
      features,
      configuration: { ...configTotals, accessories },
      hotspots,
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
    const rows = db.prepare(`SELECT country, subsidiary, COUNT(*) AS salespersons FROM accounts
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
      "SELECT 1 AS found FROM accounts WHERE role = 'salesperson' AND enabled = 1 AND country = ? LIMIT 1"
    ).get(countryName);
    if (!exists) throw new NotFoundError('Country not found.');
    const countryScope = { ...scope, country: countryName, subsidiary: null };
    const { period, params } = context(countryScope);
    const { summary, features } = periodAggregates(params);
    const people = salespersons({
      ...countryScope, status: 'all', sort: 'usage', search: null, page: 1, pageSize: 50,
    }).data.items;
    return envelope({
      country: countryName,
      summary,
      features,
      salespersons: people,
    }, countryScope, period, { definitions: true });
  }

  return { overview, trend, breakdown, salespersons, salespersonDetail, countryDetail, products, filterOptions };
}
