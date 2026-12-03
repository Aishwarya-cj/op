import { PERIODS, DEFAULT_PERIOD } from './periods.js';

export class ValidationError extends Error {
  constructor(message) { super(message); this.status = 400; this.code = 'invalid_query'; }
}
export class NotFoundError extends Error {
  constructor(message) { super(message); this.status = 404; this.code = 'not_found'; }
}

function single(query, name) {
  const value = query[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new ValidationError(`${name} must be provided once.`);
  return value.trim();
}

function label(query, name, max = 200) {
  const value = single(query, name);
  if (value === undefined || value === '') return null;
  // eslint-disable-next-line no-control-regex
  if (value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new ValidationError(`Invalid ${name}.`);
  return value;
}

function choice(query, name, allowed, fallback) {
  const value = single(query, name);
  if (value === undefined || value === '') return fallback;
  if (!allowed.includes(value)) throw new ValidationError(`${name} must be one of: ${allowed.join(', ')}.`);
  return value;
}

function integer(query, name, min, max, fallback) {
  const value = single(query, name);
  if (value === undefined || value === '') return fallback;
  if (!/^\d{1,6}$/.test(value)) throw new ValidationError(`${name} must be a whole number.`);
  const number = Number(value);
  if (number < min || number > max) throw new ValidationError(`${name} must be between ${min} and ${max}.`);
  return number;
}

// Shared scope: same period/country/subsidiary for every analytics section.
export function parseScope(query) {
  return {
    period: choice(query, 'period', Object.keys(PERIODS), DEFAULT_PERIOD),
    country: label(query, 'country'),
    subsidiary: label(query, 'subsidiary'),
  };
}

export function parseTrendQuery(query) {
  const scope = parseScope(query);
  const allowed = PERIODS[scope.period].granularities;
  return { ...scope, granularity: choice(query, 'granularity', allowed, PERIODS[scope.period].defaultGranularity) };
}

export function parseSalespersonQuery(query) {
  return {
    ...parseScope(query),
    status: choice(query, 'status', ['all', 'active', 'inactive'], 'all'),
    sort: choice(query, 'sort', ['usage', 'sessions', 'last_activity', 'name'], 'usage'),
    search: label(query, 'search', 100),
    page: integer(query, 'page', 1, 10000, 1),
    pageSize: integer(query, 'page_size', 1, 50, 20),
  };
}

export function parseProductQuery(query) {
  return {
    ...parseScope(query),
    sort: choice(query, 'sort', ['engagement', 'views', 'pdf_exports', 'opens'], 'engagement'),
    direction: choice(query, 'direction', ['desc', 'asc'], 'desc'),
    limit: integer(query, 'limit', 1, 100, 50),
  };
}

export function parseUserId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) {
    throw new ValidationError('Invalid salesperson ID.');
  }
  return value;
}

export function parseCountryName(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) {
    throw new ValidationError('Invalid country name.');
  }
  return value.trim();
}
