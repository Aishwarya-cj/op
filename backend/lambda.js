import serverless from 'serverless-http';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { loadConfig } from './src/config.js';
import { createDynamoRepo } from './src/db/dynamoRepo.js';
import { createApp } from './src/app.js';
import { ensureAdminAccount, ensureSalespersonAccount } from './src/auth/authService.js';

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

export function createLambdaApp({ env = process.env, ddbClient = null, s3Client = null } = {}) {
  const config = loadConfig(env);
  const rawDdb = ddbClient ?? new DynamoDBClient({});
  const docClient = DynamoDBDocumentClient.from(rawDdb, {
    marshallOptions: { removeUndefinedValues: true },
  });
  const s3 = s3Client ?? new S3Client({});

  const repo = createDynamoRepo({
    client: docClient,
    tables: config.dynamoTables,
  });

  const app = createApp({
    repo,
    config,
    s3Client: s3,
    s3Bucket: config.modelsS3Bucket,
    s3Prefix: config.modelsS3Prefix,
  });

  let seedPromise = null;
  async function ensureSeededOnce() {
    if (!config.autoSeedDemoAccounts || !config.demoAdminEnabled) return;
    if (!seedPromise) {
      seedPromise = (async () => {
        const adminPassword = env.DEMO_ADMIN_PASSWORD || 'Admin@123';
        const salespersonPassword = env.DEMO_SALESPERSON_PASSWORD || 'Sales@123';

        await ensureAdminAccount(repo, {
          email: 'admin@sharp.demo',
          password: adminPassword,
          name: 'Demo Admin',
          country: 'India',
          isDemo: true,
        });

        for (const person of DEMO_SALESPERSONS) {
          await ensureSalespersonAccount(repo, {
            ...person,
            password: salespersonPassword,
            isDemo: true,
          });
        }
      })().catch((error) => {
        seedPromise = null;
        throw error;
      });
    }
    await seedPromise;
  }

  const httpHandler = serverless(app);
  const handler = async (event, context) => {
    await ensureSeededOnce();
    return httpHandler(event, context);
  };

  return { app, repo, config, handler };
}

let cachedHandler = null;

export const handler = async (event, context) => {
  if (!cachedHandler) {
    cachedHandler = createLambdaApp().handler;
  }
  return cachedHandler(event, context);
};
