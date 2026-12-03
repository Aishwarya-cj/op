// Idempotent demo admin setup. Creates the account only if the email does not
// exist; never changes salesperson users, sessions or activity.
//
//   ENABLE_DEMO_ADMIN=true node scripts/setupDemoAdmin.js
//   (or: npm run setup:demo-admin  with ENABLE_DEMO_ADMIN=true in backend/.env)
//
// The demo account can sign in only while the server also runs with
// ENABLE_DEMO_ADMIN=true.

if (process.env.ENABLE_DEMO_ADMIN !== 'true') {
  console.error('Refusing to create the demo admin: set ENABLE_DEMO_ADMIN=true (demo/development only).');
  process.exit(1);
}

const { db } = await import('../src/db/database.js');
const { applyAuthSchema } = await import('../src/db/schema.js');
const { ensureAdminAccount } = await import('../src/auth/authService.js');

applyAuthSchema(db);
const result = await ensureAdminAccount(db, {
  email: 'admin@sharp.demo',
  // Documented demo credential. Override with DEMO_ADMIN_PASSWORD if desired.
  password: process.env.DEMO_ADMIN_PASSWORD || 'Admin@123',
  name: 'Demo Admin',
  country: 'India',
  isDemo: true,
});
console.log(result.created
  ? 'Demo admin account created: admin@sharp.demo (role: admin, country: India).'
  : 'Demo admin account already exists. No changes made.');
db.close();
