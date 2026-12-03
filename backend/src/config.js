import { assertTimezone } from './analytics/periods.js';

// All values come from the environment (optionally loaded from backend/.env via
// `node --env-file-if-exists=.env`). No secrets are committed here.
export function loadConfig(env = process.env) {
  const reportingTimezone = (env.REPORTING_TIMEZONE ?? '').trim() || 'Asia/Kolkata';
  assertTimezone(reportingTimezone);

  const ttlMinutes = env.ADMIN_SESSION_TTL_MINUTES === undefined || env.ADMIN_SESSION_TTL_MINUTES === ''
    ? 480 : Number(env.ADMIN_SESSION_TTL_MINUTES);
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 7 * 24 * 60) {
    throw new Error('ADMIN_SESSION_TTL_MINUTES must be an integer between 5 and 10080.');
  }

  return {
    port: 4001,
    reportingTimezone,
    adminSessionTtlMs: ttlMinutes * 60 * 1000,
    // Demo accounts (is_demo = 1) can sign in only while this is explicitly 'true'.
    demoAdminEnabled: env.ENABLE_DEMO_ADMIN === 'true',
  };
}
