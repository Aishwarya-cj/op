import { SYNC_CONFIG } from '../sync/syncConfig';

const TIMEOUT_MS = SYNC_CONFIG.requestTimeoutMs ?? 15_000;

export class ApiError extends Error {
  constructor(message, { kind = 'server', status = 0, code = 'error' } = {}) {
    super(message);
    this.kind = kind; // 'auth' | 'expired' | 'forbidden' | 'network' | 'timeout' | 'server' | 'validation' | 'not_found' | 'aborted'
    this.status = status;
    this.code = code;
  }
}

function buildQuery(params = {}) {
  const entries = Object.entries(params).filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (!entries.length) return '';
  return `?${entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')}`;
}

async function request(path, { method = 'GET', token = null, body = null, signal = null } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) throw new ApiError('Request cancelled.', { kind: 'aborted', code: 'aborted' });
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);

  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';

  try {
    const base = SYNC_CONFIG.apiUrl.replace(/\/+$/, '');
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const serverMessage = payload?.error;
      const code = payload?.code ?? 'error';
      if (response.status === 401) {
        const expired = code === 'session_expired';
        throw new ApiError(
          serverMessage || (expired ? 'Your session expired. Sign in again.' : 'Sign in to continue.'),
          { kind: expired ? 'expired' : 'auth', status: 401, code }
        );
      }
      if (response.status === 403) {
        throw new ApiError(serverMessage || 'This account does not have admin access.', {
          kind: 'forbidden', status: 403, code,
        });
      }
      if (response.status === 404) {
        throw new ApiError(serverMessage || 'Record not found.', {
          kind: 'not_found', status: 404, code,
        });
      }
      if (response.status === 400 || response.status === 429) {
        throw new ApiError(serverMessage || 'Invalid request.', {
          kind: 'validation', status: response.status, code,
        });
      }
      throw new ApiError(serverMessage || 'The analytics server could not complete this request. Try again.', {
        kind: 'server', status: response.status, code,
      });
    }

    if (!payload || payload.status !== 'ok') {
      throw new ApiError('Unexpected response from analytics server.', { kind: 'server', status: response.status });
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error?.name === 'AbortError') {
      if (timedOut) {
        throw new ApiError('Request timed out. Check your connection and try again.', {
          kind: 'timeout', code: 'timeout',
        });
      }
      throw new ApiError('Request cancelled.', { kind: 'aborted', code: 'aborted' });
    }
    throw new ApiError('Unable to reach the server. Check your internet connection or backend tunnel.', {
      kind: 'network', code: 'network_error',
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

export const authApi = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  me: (token, signal) => request('/auth/me', { token, signal }),
  logout: (token) => request('/auth/logout', { method: 'POST', token }),
};

export const adminApi = {
  login: (email, password) => request('/admin/auth/login', { method: 'POST', body: { email, password } }),
  me: (token, signal) => request('/admin/auth/me', { token, signal }),
  logout: (token) => request('/admin/auth/logout', { method: 'POST', token }),
  filters: (token, signal) => request('/admin/analytics/filters', { token, signal }),
  overview: (token, scope, signal) => request(`/admin/analytics/overview${buildQuery(scope)}`, { token, signal }),
  trend: (token, query, signal) => request(`/admin/analytics/trend${buildQuery(query)}`, { token, signal }),
  breakdown: (token, scope, signal) => request(`/admin/analytics/breakdown${buildQuery(scope)}`, { token, signal }),
  salespersons: (token, query, signal) => request(`/admin/analytics/salespersons${buildQuery(query)}`, { token, signal }),
  salespersonDetail: (token, userId, scope, signal) =>
    request(`/admin/analytics/salespersons/${encodeURIComponent(userId)}${buildQuery(scope)}`, { token, signal }),
  countryDetail: (token, country, scope, signal) =>
    request(`/admin/analytics/countries/${encodeURIComponent(country)}${buildQuery(scope)}`, { token, signal }),
  products: (token, query, signal) => request(`/admin/analytics/products${buildQuery(query)}`, { token, signal }),
};
