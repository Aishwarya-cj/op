import express from 'express';
import { createBatchSync } from './sync/batchSync.js';
import { createAuthService, AuthError, bearerToken } from './auth/authService.js';
import { createAnalyticsService } from './analytics/analyticsService.js';
import { createAdminRouter } from './analytics/adminRoutes.js';
import { createAuthRouter } from './auth/authRoutes.js';
import { createModelRouter } from './models/modelRoutes.js';

// Builds the Express app around an injected database so tests can use an
// in-memory SQLite database. server.js only opens the real DB and listens.
export function createApp({ db, config, getDatabaseStatus = () => ({}), now = () => Date.now(), modelsDir } = {}) {
  const app = express();
  const saveBatch = createBatchSync(db, { timezone: config.reportingTimezone });
  const auth = createAuthService(db, {
    sessionTtlMs: config.adminSessionTtlMs, demoEnabled: config.demoAdminEnabled, now,
  });
  const analytics = createAnalyticsService(db, { timezone: config.reportingTimezone, now });
  app.use(express.json({ limit: '5mb' }));

  app.get('/health', (req, res) => res.json({
    status: 'ok', service: 'Sharp analytics and daily sync POC', schema_version: 1,
  }));
  app.get('/database-status', (req, res) => res.json({
    status: 'ok', tables: getDatabaseStatus(),
    successfulBatches: db.prepare('SELECT COUNT(*) AS count FROM sync_batches').get().count,
    lastBatch: db.prepare(`SELECT batch_id, device_id, received_at FROM sync_batches
      ORDER BY received_at DESC LIMIT 1`).get() ?? null,
  }));

  // Authenticated, ownership-checked batch upload: every session in the batch
  // must belong to the server-authenticated salesperson token.
  app.post('/sync/batch', (req, res) => {
    try {
      const { user } = auth.authenticateUser(bearerToken(req));
      const result = saveBatch(req.body, { authenticatedUserId: user.user_id });
      console.log('Batch acknowledged:', result.batch_id, 'source:', req.get('X-Sync-Source') ?? 'unknown');
      res.json(result);
    } catch (error) {
      if (error instanceof AuthError) {
        return res.status(error.status).json({
          status: 'error',
          code: error.code ?? 'auth_error',
          error: error.message,
        });
      }
      console.error('Batch rejected:', error.message);
      res.status(error.status ?? 500).json({
        status: 'error',
        error: error.status ? error.message : 'Could not store the batch. Retry later.',
      });
    }
  });

  // Retire the old multi-request upload path so an old build cannot silently
  // keep uploading on its former 30-second policy.
  app.post(['/sync/session', '/sync/events'], (req, res) => res.status(410).json({
    status: 'error', error: 'Install the daily-sync app update. Use POST /sync/batch.',
  }));

  app.use('/auth', createAuthRouter({ auth }));
  app.use('/admin', createAdminRouter({ auth, analytics }));
  app.use('/models', createModelRouter({ modelsDir }));

  app.use((error, req, res, next) => {
    res.status(error.status ?? 500).json({
      status: 'error',
      error: error.type === 'entity.too.large' ? 'Request body too large.'
        : error.status === 400 ? 'Invalid JSON request.' : 'Server error.',
    });
  });
  return app;
}
