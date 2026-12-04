// Reporting periods in a named IANA timezone. Stored timestamps remain UTC ISO
// strings; only period/bucket boundaries are computed in the reporting zone.
// Boundaries: inclusive start, exclusive end.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const formatters = new Map();

export const PERIODS = {
  last_7_days: { label: 'Last 7 days', granularities: ['day'], defaultGranularity: 'day' },
  last_30_days: { label: 'Last 30 days', granularities: ['day', 'week'], defaultGranularity: 'day' },
  this_quarter: { label: 'This quarter', granularities: ['day', 'week', 'month'], defaultGranularity: 'week' },
  this_year: { label: 'This year', granularities: ['week', 'month', 'quarter'], defaultGranularity: 'month' },
};
export const DEFAULT_PERIOD = 'last_30_days';

export function assertTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(0);
    return timezone;
  } catch {
    throw new Error(`Invalid reporting timezone: ${timezone}`);
  }
}

function formatter(timezone) {
  if (!formatters.has(timezone)) {
    formatters.set(timezone, new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(timezone);
}

export function zonedParts(ms, timezone) {
  const parts = {};
  for (const part of formatter(timezone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute, second: parts.second };
}

function offsetMs(ms, timezone) {
  const p = zonedParts(ms, timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// Civil date (normalised by Date.UTC, so day overflow is allowed).
function civil(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
const civilKey = (c) => `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;

// Converts a UTC timestamp (ISO string or epoch ms) into YYYY-MM-DD in the reporting timezone.
export function localDateKey(isoOrMs, timezone) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) throw new Error(`Invalid timestamp: ${isoOrMs}`);
  return civilKey(zonedParts(ms, timezone));
}

// UTC instant of local midnight at the given civil date in the timezone.
export function localMidnightUtc(year, month, day, timezone) {
  const c = civil(year, month, day);
  const guess = Date.UTC(c.year, c.month - 1, c.day);
  let instant = guess - offsetMs(guess, timezone);
  const corrected = guess - offsetMs(instant, timezone);
  if (corrected !== instant) instant = corrected;
  return instant;
}

export function resolvePeriod(key, nowMs, timezone) {
  const definition = PERIODS[key];
  if (!definition) throw new Error(`Unknown period: ${key}`);
  const today = zonedParts(nowMs, timezone);
  let startCivil;
  if (key === 'last_7_days') startCivil = civil(today.year, today.month, today.day - 6);
  else if (key === 'last_30_days') startCivil = civil(today.year, today.month, today.day - 29);
  else if (key === 'this_quarter') startCivil = civil(today.year, Math.floor((today.month - 1) / 3) * 3 + 1, 1);
  else startCivil = civil(today.year, 1, 1);
  const startMs = localMidnightUtc(startCivil.year, startCivil.month, startCivil.day, timezone);
  // Every period runs up to the end of today (local), i.e. includes today.
  const endMs = localMidnightUtc(today.year, today.month, today.day + 1, timezone);
  return {
    key, label: definition.label, timezone,
    start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(),
    start_ms: startMs, end_ms: endMs,
    start_date: civilKey(startCivil),
    end_date_inclusive: civilKey(civil(today.year, today.month, today.day)),
    includes_today: true,
    boundaries: 'Inclusive start, exclusive end (local midnight after today).',
    granularities: definition.granularities,
    default_granularity: definition.defaultGranularity,
    start_civil: startCivil,
  };
}

function bucketStart(c, granularity) {
  if (granularity === 'day') return c;
  if (granularity === 'week') {
    const weekday = (new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay() + 6) % 7; // Monday = 0
    return civil(c.year, c.month, c.day - weekday);
  }
  if (granularity === 'month') return civil(c.year, c.month, 1);
  return civil(c.year, Math.floor((c.month - 1) / 3) * 3 + 1, 1);
}
function nextBucket(c, granularity) {
  if (granularity === 'day') return civil(c.year, c.month, c.day + 1);
  if (granularity === 'week') return civil(c.year, c.month, c.day + 7);
  if (granularity === 'month') return civil(c.year, c.month + 1, 1);
  return civil(c.year, c.month + 3, 1);
}
function bucketLabel(c, granularity) {
  if (granularity === 'month') return MONTHS[c.month - 1];
  if (granularity === 'quarter') return `Q${Math.floor((c.month - 1) / 3) + 1}`;
  return `${MONTHS[c.month - 1]} ${c.day}`;
}

// Contiguous buckets covering the whole period; first/last are clipped to it.
export function buildBuckets(period, granularity) {
  if (!period.granularities.includes(granularity)) throw new Error('Unsupported granularity.');
  const buckets = [];
  let cursor = bucketStart(period.start_civil, granularity);
  while (buckets.length < 400) {
    const startMs = localMidnightUtc(cursor.year, cursor.month, cursor.day, period.timezone);
    if (startMs >= period.end_ms) break;
    const next = nextBucket(cursor, granularity);
    const endMs = localMidnightUtc(next.year, next.month, next.day, period.timezone);
    if (endMs > period.start_ms) {
      const clippedStart = Math.max(startMs, period.start_ms);
      const clippedEnd = Math.min(endMs, period.end_ms);
      buckets.push({
        key: civilKey(cursor), label: bucketLabel(cursor, granularity),
        start: new Date(clippedStart).toISOString(),
        end: new Date(clippedEnd).toISOString(),
        start_date: localDateKey(clippedStart, period.timezone),
        end_date_inclusive: localDateKey(clippedEnd - 1, period.timezone),
      });
    }
    cursor = next;
  }
  return buckets;
}
