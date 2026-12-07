import { resolvePeriod, buildBuckets, PERIODS, DEFAULT_PERIOD } from './periods.js';
import { NotFoundError } from './validation.js';
import { resolveRepo } from '../db/sqliteRepo.js';

// Backend-side aggregation directly over the simplified 4-table schema
// (accounts + daily_usage). Every query reads at most 1 row per salesperson
// per calendar day and runs identically on local SQLite and AWS DynamoDB.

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

const ratio = (numerator, denominator) => (denominator > 0 ? Math.round(numerator / denominator) : null);
const percent = (numerator, denominator) => (denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null);
const humanize = (id) => {
  const text = String(id).replace(/[-_]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : String(id);
};

function compareCi(a, b) {
  const al = String(a ?? '').toLowerCase();
  const bl = String(b ?? '').toLowerCase();
  if (al < bl) return -1;
  if (al > bl) return 1;
  return 0;
}

function maxIso(current, candidate) {
  if (!candidate) return current;
  if (!current || candidate > current) return candidate;
  return current;
}

export function createAnalyticsService(dbOrRepo, { timezone, now = () => Date.now() }) {
  const repo = resolveRepo(dbOrRepo);

  async function eligibleSalespersons(scope) {
    return repo.listAccounts({
      role: 'salesperson',
      enabled: true,
      country: scope.country ?? null,
      subsidiary: scope.subsidiary ?? null,
    });
  }

  async function freshness(scope) {
    const [allSalespersons, allDays, latestBatch] = await Promise.all([
      repo.listAccounts({ role: 'salesperson' }),
      repo.listDailyUsageAll(),
      repo.getLatestSyncBatch(),
    ]);

    const allSalespersonIds = new Set(allSalespersons.map((a) => a.user_id));
    const eligibleIds = new Set(
      allSalespersons
        .filter((a) => a.enabled === 1
          && (!scope.country || a.country === scope.country)
          && (!scope.subsidiary || a.subsidiary === scope.subsidiary))
        .map((a) => a.user_id)
    );

    let dataReceived = null;
    let lastActivity = null;
    let allSessions = 0;

    for (const d of allDays) {
      if (allSalespersonIds.has(d.user_id)) {
        allSessions += d.sessions_count;
      }
      if (eligibleIds.has(d.user_id)) {
        dataReceived = maxIso(dataReceived, d.updated_at);
        lastActivity = maxIso(lastActivity, d.last_activity_at);
      }
    }

    return {
      latest_batch_received_at: latestBatch?.received_at ?? null,
      latest_data_received_at: dataReceived,
      latest_activity_at: lastActivity,
      has_synced_data: allSessions > 0,
    };
  }

  async function envelope(data, scope, period, { definitions = false, filters = {} } = {}) {
    const { start_ms, end_ms, start_civil, ...periodMeta } = period;
    return {
      status: 'ok',
      data,
      meta: {
        filters: { period: scope.period, country: scope.country, subsidiary: scope.subsidiary, ...filters },
        period: periodMeta,
        timezone,
        generated_at: new Date(now()).toISOString(),
        freshness: await freshness(scope),
        ...(definitions ? { definitions: DEFINITIONS } : {}),
      },
    };
  }

  function computePeriodAggregates(eligibleAccounts, periodDays) {
    const total = eligibleAccounts.length;
    const activeUsers = new Set();
    const view3dUsers = new Set();
    const configUsers = new Set();
    const hotspotUsers = new Set();
    const arUsers = new Set();

    let sessions = 0;
    let foreground_ms = 0;
    let view_3d_ms = 0;
    let view_3d_opens = 0;
    let config_ms = 0;
    let config_opens = 0;
    let config_changes = 0;
    let config_adds = 0;
    let config_removes = 0;
    let hotspot_ms = 0;
    let hotspot_opens = 0;
    let ar_ms = 0;
    let ar_opens = 0;
    let pdf_exports = 0;
    let product_views = 0;

    for (const d of periodDays) {
      sessions += d.sessions_count;
      foreground_ms += d.foreground_ms;
      view_3d_ms += d.view_3d_ms;
      view_3d_opens += d.view_3d_opens;
      config_ms += d.config_ms;
      config_opens += d.config_opens;
      config_changes += d.config_changes;
      config_adds += d.config_adds;
      config_removes += d.config_removes;
      hotspot_ms += d.hotspot_ms;
      hotspot_opens += d.hotspot_opens;
      ar_ms += d.ar_ms;
      ar_opens += d.ar_opens;
      pdf_exports += d.pdf_exports;
      product_views += d.product_views;

      if (d.sessions_count > 0) activeUsers.add(d.user_id);
      if (d.view_3d_opens > 0) view3dUsers.add(d.user_id);
      if (d.config_opens > 0) configUsers.add(d.user_id);
      if (d.hotspot_opens > 0) hotspotUsers.add(d.user_id);
      if (d.ar_opens > 0) arUsers.add(d.user_id);
    }

    const active = activeUsers.size;
    const summary = {
      total_salespersons: total,
      active_salespersons: active,
      inactive_salespersons: total - active,
      adoption_percent: percent(active, total),
      sessions,
      foreground_ms,
      average_usage_per_user_ms: ratio(foreground_ms, total),
      average_usage_per_active_ms: ratio(foreground_ms, active),
      average_session_ms: ratio(foreground_ms, sessions),
      pdf_exports,
      product_views,
    };

    const features = [
      { key: 'view_3d', label: '3D View', opens: view_3d_opens, duration_ms: view_3d_ms, salespersons: view3dUsers.size },
      { key: 'configuration', label: 'Configuration', opens: config_opens, duration_ms: config_ms, salespersons: configUsers.size },
      { key: 'hotspot', label: 'Hotspot', opens: hotspot_opens, duration_ms: hotspot_ms, salespersons: hotspotUsers.size },
      { key: 'ar', label: 'AR', opens: ar_opens, duration_ms: ar_ms, salespersons: arUsers.size },
    ];

    const configTotals = {
      changes: config_changes,
      adds: config_adds,
      removes: config_removes,
    };

    return { summary, features, configTotals };
  }

  function rollupBreakdowns(periodDays) {
    const productMap = new Map();
    const accessoryMap = new Map();
    const hotspotMap = new Map();

    for (const r of periodDays) {
      const products = r.products ?? {};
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

      const accessories = r.accessories ?? {};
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

      const hotspots = r.hotspots ?? {};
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

  function buildProductRows(periodDays, { sort = 'engagement', direction = 'desc', limit = 50 } = {}) {
    const { productMap } = rollupBreakdowns(periodDays);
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

  async function loadScopedPeriod(scope) {
    const period = resolvePeriod(scope.period, now(), timezone);
    const [eligible, rawDays] = await Promise.all([
      eligibleSalespersons(scope),
      repo.listDailyUsageByRange({ startDate: period.start_date, endDate: period.end_date_inclusive }),
    ]);
    const eligibleIds = new Set(eligible.map((a) => a.user_id));
    const periodDays = rawDays.filter((d) => eligibleIds.has(d.user_id));
    return { period, eligible, periodDays };
  }

  async function overview(scope) {
    const { period, eligible, periodDays } = await loadScopedPeriod(scope);
    const { summary, features, configTotals } = computePeriodAggregates(eligible, periodDays);
    const { accessories, hotspots } = rollupBreakdowns(periodDays);
    return envelope({
      summary,
      features,
      configuration: { ...configTotals, accessories },
      hotspots,
    }, scope, period, { definitions: true });
  }

  async function trend(query) {
    const { period, periodDays } = await loadScopedPeriod(query);
    const buckets = buildBuckets(period, query.granularity);

    const points = buckets.map((bucket) => {
      let sessions = 0;
      let foreground_ms = 0;
      let feature_ms = 0;
      let pdf_exports = 0;
      let product_views = 0;
      const activeUsers = new Set();

      for (const r of periodDays) {
        if (r.date >= bucket.start_date && r.date <= bucket.end_date_inclusive) {
          sessions += r.sessions_count;
          foreground_ms += r.foreground_ms;
          feature_ms += r.view_3d_ms + r.config_ms + r.hotspot_ms + r.ar_ms;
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

  async function breakdown(scope) {
    const { period, eligible, periodDays } = await loadScopedPeriod(scope);
    const perUser = new Map();
    for (const d of periodDays) {
      if (d.sessions_count <= 0) continue;
      const entry = perUser.get(d.user_id) ?? { sessions: 0, foreground_ms: 0 };
      entry.sessions += d.sessions_count;
      entry.foreground_ms += d.foreground_ms;
      perUser.set(d.user_id, entry);
    }

    const subMap = new Map();
    for (const u of eligible) {
      const key = `${u.country}\0${u.subsidiary}`;
      let s = subMap.get(key);
      if (!s) {
        s = {
          country: u.country,
          subsidiary: u.subsidiary,
          label: u.subsidiary,
          total_users: 0,
          active_users: 0,
          sessions: 0,
          foreground_ms: 0,
        };
        subMap.set(key, s);
      }
      s.total_users += 1;
      const usage = perUser.get(u.user_id);
      if (usage) {
        s.active_users += 1;
        s.sessions += usage.sessions;
        s.foreground_ms += usage.foreground_ms;
      }
    }

    const rank = (a, b) => b.foreground_ms - a.foreground_ms
      || (b.adoption_percent ?? -1) - (a.adoption_percent ?? -1)
      || String(a.label).localeCompare(String(b.label));

    const subsidiaries = [...subMap.values()]
      .map((r) => ({ ...r, adoption_percent: percent(r.active_users, r.total_users) }))
      .sort(rank);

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

  async function salespersons(query) {
    const period = resolvePeriod(query.period, now(), timezone);
    const [eligible, periodDaysRaw, allDaysRaw] = await Promise.all([
      eligibleSalespersons(query),
      repo.listDailyUsageByRange({ startDate: period.start_date, endDate: period.end_date_inclusive }),
      repo.listDailyUsageAll(),
    ]);

    const perUserPeriod = new Map();
    for (const d of periodDaysRaw) {
      if (d.sessions_count <= 0) continue;
      const u = perUserPeriod.get(d.user_id) ?? { sessions: 0, foreground_ms: 0 };
      u.sessions += d.sessions_count;
      u.foreground_ms += d.foreground_ms;
      perUserPeriod.set(d.user_id, u);
    }

    const lastActivityByUser = new Map();
    for (const d of allDaysRaw) {
      if (d.last_activity_at) {
        lastActivityByUser.set(d.user_id, maxIso(lastActivityByUser.get(d.user_id) ?? null, d.last_activity_at));
      }
    }

    const needle = query.search ? query.search.toLowerCase() : null;
    const rows = eligible
      .filter((e) => !needle || e.name.toLowerCase().includes(needle) || e.user_id.toLowerCase().includes(needle))
      .map((e) => {
        const usage = perUserPeriod.get(e.user_id);
        return {
          user_id: e.user_id,
          name: e.name,
          country: e.country,
          subsidiary: e.subsidiary,
          is_active: usage ? 1 : 0,
          sessions: usage?.sessions ?? 0,
          foreground_ms: usage?.foreground_ms ?? 0,
          last_activity_at: lastActivityByUser.get(e.user_id) ?? null,
          last_login_at: e.last_login_at ?? null,
        };
      });

    const totalCount = rows.length;
    const activeCount = rows.reduce((sum, r) => sum + r.is_active, 0);
    const filtered = query.status === 'active'
      ? rows.filter((r) => r.is_active === 1)
      : query.status === 'inactive'
        ? rows.filter((r) => r.is_active === 0)
        : rows;

    const cmpName = (a, b) => compareCi(a.name, b.name) || String(a.user_id).localeCompare(String(b.user_id));
    const sorters = {
      usage: (a, b) => b.foreground_ms - a.foreground_ms || b.sessions - a.sessions || cmpName(a, b),
      sessions: (a, b) => b.sessions - a.sessions || b.foreground_ms - a.foreground_ms || cmpName(a, b),
      last_activity: (a, b) => {
        const aNull = a.last_activity_at ? 0 : 1;
        const bNull = b.last_activity_at ? 0 : 1;
        if (aNull !== bNull) return aNull - bNull;
        if (a.last_activity_at && b.last_activity_at && a.last_activity_at !== b.last_activity_at) {
          return b.last_activity_at.localeCompare(a.last_activity_at);
        }
        return cmpName(a, b);
      },
      name: cmpName,
    };

    const sorted = [...filtered].sort(sorters[query.sort] ?? sorters.usage);
    const offset = (query.page - 1) * query.pageSize;
    const items = sorted.slice(offset, offset + query.pageSize).map((r) => ({
      user_id: r.user_id,
      name: r.name,
      country: r.country,
      subsidiary: r.subsidiary,
      status: r.is_active ? 'active' : 'inactive',
      sessions: r.sessions,
      foreground_ms: r.foreground_ms,
      last_activity_at: r.last_activity_at,
      last_login_at: r.last_login_at,
    }));

    return envelope({
      items,
      counts: { all: totalCount, active: activeCount, inactive: totalCount - activeCount },
      page: query.page,
      page_size: query.pageSize,
      total_items: filtered.length,
      total_pages: Math.max(1, Math.ceil(filtered.length / query.pageSize)),
    }, query, period, {
      filters: { status: query.status, sort: query.sort, search: query.search, page: query.page, page_size: query.pageSize },
    });
  }

  async function salespersonDetail(userId, scope) {
    const user = await repo.getAccountById(userId);
    if (!user || user.role !== 'salesperson') throw new NotFoundError('Salesperson not found.');
    const period = resolvePeriod(scope.period, now(), timezone);
    const [periodDays, allUserDays] = await Promise.all([
      repo.listDailyUsageByRange({ startDate: period.start_date, endDate: period.end_date_inclusive, userId }),
      repo.listDailyUsageAll({ userId }),
    ]);

    const { summary, features, configTotals } = computePeriodAggregates([user], periodDays);
    const { accessories, hotspots } = rollupBreakdowns(periodDays);
    let lastActivityAt = null;
    for (const d of allUserDays) {
      lastActivityAt = maxIso(lastActivityAt, d.last_activity_at);
    }
    const matchesFilters = (!scope.country || scope.country === user.country)
      && (!scope.subsidiary || scope.subsidiary === user.subsidiary);

    return envelope({
      salesperson: {
        user_id: user.user_id,
        name: user.name,
        country: user.country,
        subsidiary: user.subsidiary,
        enabled: user.enabled === 1,
        matches_filters: matchesFilters,
      },
      status: summary.sessions > 0 ? 'active' : 'inactive',
      summary: {
        sessions: summary.sessions,
        foreground_ms: summary.foreground_ms,
        average_session_ms: summary.average_session_ms,
        pdf_exports: summary.pdf_exports,
        product_views: summary.product_views,
      },
      last_activity_at: lastActivityAt,
      last_login: user.last_login_at
        ? { available: true, at: user.last_login_at }
        : { available: false, at: null },
      features,
      configuration: { ...configTotals, accessories },
      hotspots,
      products: buildProductRows(periodDays, { sort: 'engagement', limit: 10 }),
    }, scope, period, { definitions: true });
  }

  async function products(query) {
    const { period, periodDays } = await loadScopedPeriod(query);
    return envelope(buildProductRows(periodDays, query), query, period, {
      filters: { sort: query.sort, direction: query.direction, limit: query.limit },
    });
  }

  async function filterOptions() {
    const accounts = await repo.listAccounts({ role: 'salesperson', enabled: true });
    const groupMap = new Map();
    for (const a of accounts) {
      const key = `${a.country}\0${a.subsidiary}`;
      const existing = groupMap.get(key) ?? { country: a.country, subsidiary: a.subsidiary, salespersons: 0 };
      existing.salespersons += 1;
      groupMap.set(key, existing);
    }
    const rows = [...groupMap.values()].sort(
      (a, b) => compareCi(a.country, b.country) || compareCi(a.subsidiary, b.subsidiary)
    );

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

  async function countryDetail(countryName, scope) {
    const existing = await repo.listAccounts({ role: 'salesperson', enabled: true, country: countryName });
    if (existing.length === 0) throw new NotFoundError('Country not found.');
    const countryScope = { ...scope, country: countryName, subsidiary: null };
    const { period, eligible, periodDays } = await loadScopedPeriod(countryScope);
    const { summary, features } = computePeriodAggregates(eligible, periodDays);
    const peopleRes = await salespersons({
      ...countryScope, status: 'all', sort: 'usage', search: null, page: 1, pageSize: 50,
    });
    return envelope({
      country: countryName,
      summary,
      features,
      salespersons: peopleRes.data.items,
    }, countryScope, period, { definitions: true });
  }

  return { overview, trend, breakdown, salespersons, salespersonDetail, countryDetail, products, filterOptions };
}
