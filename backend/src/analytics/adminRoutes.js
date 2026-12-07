import express from 'express';
import { AuthError, bearerToken } from '../auth/authService.js';
import {
  parseScope, parseTrendQuery, parseSalespersonQuery, parseProductQuery, parseUserId, parseCountryName,
} from './validation.js';

// Thin route layer: validation -> service -> JSON. All analytics routes require
// a valid, unexpired admin session whose role comes from the server database.
export function createAdminRouter({ auth, analytics }) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  function sendError(res, error) {
    if (error instanceof AuthError || [400, 404].includes(error.status)) {
      if (error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.status).json({ status: 'error', code: error.code ?? 'error', error: error.message });
    }
    // Never log request bodies/headers here (they may contain credentials or tokens).
    console.error('Admin API error:', error.message);
    return res.status(500).json({ status: 'error', code: 'server_error', error: 'Server error. Try again.' });
  }

  const handle = (fn) => async (req, res) => {
    try {
      res.json(await fn(req, res));
    } catch (error) {
      sendError(res, error);
    }
  };

  async function requireAdmin(req, res, next) {
    try {
      req.admin = await auth.authenticate(bearerToken(req));
      next();
    } catch (error) {
      sendError(res, error);
    }
  }

  router.post('/auth/login', handle(async (req) => {
    const { email, password } = req.body ?? {};
    const session = await auth.login(email, password, req.ip);
    return { status: 'ok', data: session };
  }));

  router.get('/auth/me', requireAdmin, handle(async (req) => ({
    status: 'ok', data: { admin: req.admin.admin, expires_at: req.admin.expires_at },
  })));

  // Revokes the presented token. Succeeds even if it already expired.
  router.post('/auth/logout', handle(async (req) => {
    await auth.logout(bearerToken(req));
    return { status: 'ok', data: { signed_out: true } };
  }));

  router.use('/analytics', requireAdmin);
  router.get('/analytics/filters', handle(async () => analytics.filterOptions()));
  router.get('/analytics/overview', handle(async (req) => analytics.overview(parseScope(req.query))));
  router.get('/analytics/trend', handle(async (req) => analytics.trend(parseTrendQuery(req.query))));
  router.get('/analytics/breakdown', handle(async (req) => analytics.breakdown(parseScope(req.query))));
  router.get('/analytics/salespersons', handle(async (req) => analytics.salespersons(parseSalespersonQuery(req.query))));
  router.get('/analytics/salespersons/:userId', handle(async (req) =>
    analytics.salespersonDetail(parseUserId(req.params.userId), parseScope(req.query))));
  router.get('/analytics/countries/:country', handle(async (req) =>
    analytics.countryDetail(parseCountryName(req.params.country), parseScope(req.query))));
  router.get('/analytics/products', handle(async (req) => analytics.products(parseProductQuery(req.query))));

  router.use((req, res) => res.status(404).json({ status: 'error', code: 'not_found', error: 'Not found.' }));
  return router;
}
