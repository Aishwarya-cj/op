import express from 'express';
import { AuthError, bearerToken } from './authService.js';

// Shared authentication routes for both Admin and Salesperson accounts.
// Role is always determined from the server database, never from the client.
export function createAuthRouter({ auth }) {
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
    console.error('Auth API error:', error.message);
    return res.status(500).json({ status: 'error', code: 'server_error', error: 'Server error. Try again.' });
  }

  const handle = (fn) => async (req, res) => {
    try {
      res.json(await fn(req, res));
    } catch (error) {
      sendError(res, error);
    }
  };

  router.post('/login', handle(async (req) => {
    const { email, password } = req.body ?? {};
    const session = await auth.loginAccount(email, password, req.ip);
    return { status: 'ok', data: session };
  }));

  router.get('/me', handle(async (req) => {
    const session = await auth.authenticateAny(bearerToken(req));
    return { status: 'ok', data: session };
  }));

  router.post('/logout', handle(async (req) => {
    await auth.logout(bearerToken(req));
    return { status: 'ok', data: { signed_out: true } };
  }));

  return router;
}
