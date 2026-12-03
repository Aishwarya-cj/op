import { db, getDatabaseStatus } from './src/db/database.js';
import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';

const config = loadConfig();
const app = createApp({ db, config, getDatabaseStatus });

app.listen(config.port, '0.0.0.0', (error) => {
  if (error) throw error;
  console.log(`Daily sync backend running at http://localhost:${config.port}`);
  console.log(`Reporting timezone: ${config.reportingTimezone}. Demo admin sign-in: ${config.demoAdminEnabled ? 'enabled' : 'disabled'}.`);
});
