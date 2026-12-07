import express from 'express';
import { createBatchSync } from './sync/batchSync.js';
import { createAuthService, AuthError, bearerToken } from './auth/authService.js';
import { createAnalyticsService } from './analytics/analyticsService.js';
import { createAdminRouter } from './analytics/adminRoutes.js';
import { createAuthRouter } from './auth/authRoutes.js';
import { createModelRouter } from './models/modelRoutes.js';
import { resolveRepo } from './db/sqliteRepo.js';

// Builds the Express app around either a SQLite db (local dev/tests) or an async
// repository (SQLite repo or AWS DynamoDB repo). server.js listens locally;
// lambda.js wraps this exact Express app for AWS API Gateway + Lambda.
export function createApp({
  db,
  repo,
  config,
  getDatabaseStatus,
  now = () => Date.now(),
  modelsDir,
  s3Client = null,
  s3Bucket = config?.modelsS3Bucket ?? null,
  s3Prefix = config?.modelsS3Prefix ?? 'models',
  presignUrl = null,
} = {}) {
  const app = express();
  const activeRepo = repo ?? resolveRepo(db);
  const saveBatch = createBatchSync(db ?? activeRepo, { timezone: config.reportingTimezone });
  const auth = createAuthService(activeRepo, {
    sessionTtlMs: config.adminSessionTtlMs, demoEnabled: config.demoAdminEnabled, now,
  });
  const analytics = createAnalyticsService(activeRepo, { timezone: config.reportingTimezone, now });
  app.use(express.json({ limit: '5mb' }));

  app.get('/health', (req, res) => res.json({
    status: 'ok',
    service: 'Sharp analytics and daily sync POC',
    schema_version: 1,
    storage: activeRepo.kind ?? 'sqlite',
  }));

  app.get('/database-status', async (req, res) => {
    try {
      const [tables, successfulBatches, lastBatch] = await Promise.all([
        typeof getDatabaseStatus === 'function' ? getDatabaseStatus() : activeRepo.getStatus(),
        activeRepo.countSyncBatches(),
        activeRepo.getLatestSyncBatch(),
      ]);
      res.json({
        status: 'ok',
        storage: activeRepo.kind ?? 'sqlite',
        tables,
        successfulBatches,
        lastBatch,
      });
    } catch (error) {
      console.error('Database status error:', error.message);
      res.status(500).json({ status: 'error', error: 'Could not read database status.' });
    }
  });

  // Authenticated, ownership-checked batch upload: every session in the batch
  // must belong to the server-authenticated salesperson token.
  app.post('/sync/batch', async (req, res) => {
    try {
      const { user } = await auth.authenticateUser(bearerToken(req));
      const result = await saveBatch(req.body, { authenticatedUserId: user.user_id });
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
  app.use('/models', createModelRouter({ modelsDir, s3Client, s3Bucket, s3Prefix, presignUrl }));

  app.use((error, req, res, next) => {
    res.status(error.status ?? 500).json({
      status: 'error',
      error: error.type === 'entity.too.large' ? 'Request body too large.'
        : error.status === 400 ? 'Invalid JSON request.' : 'Server error.',
    });
  });
  return app;
}
