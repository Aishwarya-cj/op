import { assertTimezone } from './analytics/periods.js';

// All values come from the environment (optionally loaded from backend/.env via
// `node --env-file-if-exists=.env` locally, or Lambda environment variables on AWS).
// No secrets are committed here.
export function loadConfig(env = process.env) {
  const reportingTimezone = (env.REPORTING_TIMEZONE ?? '').trim() || 'Asia/Kolkata';
  assertTimezone(reportingTimezone);

  const ttlMinutes = env.ADMIN_SESSION_TTL_MINUTES === undefined || env.ADMIN_SESSION_TTL_MINUTES === ''
    ? 480 : Number(env.ADMIN_SESSION_TTL_MINUTES);
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 7 * 24 * 60) {
    throw new Error('ADMIN_SESSION_TTL_MINUTES must be an integer between 5 and 10080.');
  }

  const databaseEngine = ((env.DATABASE_ENGINE ?? '').trim().toLowerCase() || 'sqlite');
  if (!['sqlite', 'dynamodb'].includes(databaseEngine)) {
    throw new Error('DATABASE_ENGINE must be either "sqlite" or "dynamodb".');
  }

  return {
    port: Number(env.PORT) || 4001,
    reportingTimezone,
    adminSessionTtlMs: ttlMinutes * 60 * 1000,
    // Demo accounts (is_demo = 1) can sign in only while this is explicitly 'true'.
    demoAdminEnabled: env.ENABLE_DEMO_ADMIN === 'true',
    autoSeedDemoAccounts: env.AUTO_SEED_DEMO_ACCOUNTS === 'true',
    databaseEngine,
    dynamoTables: {
      accounts: (env.ACCOUNTS_TABLE ?? '').trim(),
      authSessions: (env.AUTH_SESSIONS_TABLE ?? '').trim(),
      dailyUsage: (env.DAILY_USAGE_TABLE ?? '').trim(),
      syncBatches: (env.SYNC_BATCHES_TABLE ?? '').trim(),
    },
    modelsS3Bucket: (env.MODELS_S3_BUCKET ?? '').trim() || null,
    modelsS3Prefix: (env.MODELS_S3_PREFIX ?? '').trim() || 'models',
  };
}
