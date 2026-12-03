// Idempotent demo salesperson setup. Creates demo salesperson accounts across
// multiple countries/subsidiaries without creating any fake sessions or events.
//
//   ENABLE_DEMO_ADMIN=true node scripts/setupDemoSalespersons.js
//   (or: npm run setup:demo-salespersons  with ENABLE_DEMO_ADMIN=true in backend/.env)
//
// Demo accounts can sign in only while the server runs with ENABLE_DEMO_ADMIN=true.

if (process.env.ENABLE_DEMO_ADMIN !== 'true' && process.env.ENABLE_DEMO_USERS !== 'true') {
  console.error('Refusing to create demo salespersons: set ENABLE_DEMO_ADMIN=true (demo/development only).');
  process.exit(1);
}

const { db } = await import('../src/db/database.js');
const { applyCoreSchema, applyAuthSchema } = await import('../src/db/schema.js');
const { ensureSalespersonAccount } = await import('../src/auth/authService.js');

applyCoreSchema(db);
applyAuthSchema(db);

const DEMO_PASSWORD = process.env.DEMO_SALESPERSON_PASSWORD || 'Sales@123';

const DEMO_SALESPERSONS = [
  {
    userId: 'sp-in-001',
    name: 'Aarav Mehta',
    email: 'aarav.mehta@sharp.demo',
    country: 'India',
    subsidiary: 'Sharp India',
  },
  {
    userId: 'sp-uk-001',
    name: 'Hannah Reid',
    email: 'hannah.reid@sharp.demo',
    country: 'United Kingdom',
    subsidiary: 'Sharp UK',
  },
  {
    userId: 'sp-de-001',
    name: 'Lukas Weber',
    email: 'lukas.weber@sharp.demo',
    country: 'Germany',
    subsidiary: 'Sharp Germany',
  },
];

for (const person of DEMO_SALESPERSONS) {
  const result = await ensureSalespersonAccount(db, {
    ...person,
    password: DEMO_PASSWORD,
    isDemo: true,
  });
  console.log(
    result.created
      ? `Created demo salesperson: ${person.email} (${person.userId}, ${person.country} / ${person.subsidiary})`
      : `Demo salesperson already exists: ${person.email} (${person.userId}). No changes made.`
  );
}

db.close();
