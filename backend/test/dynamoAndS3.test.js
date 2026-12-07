import test from 'node:test';
import assert from 'node:assert/strict';
import { createDynamoRepo } from '../src/db/dynamoRepo.js';
import { createApp } from '../src/app.js';
import { ensureAdminAccount, ensureSalespersonAccount } from '../src/auth/authService.js';
import { loadConfig } from '../src/config.js';

const TABLES = {
  accounts: 'test-accounts',
  authSessions: 'test-auth-sessions',
  dailyUsage: 'test-daily-usage',
  syncBatches: 'test-sync-batches',
};

// Faithful in-memory mock of DynamoDBDocumentClient supporting Get, Put, Update,
// Query (base keys + EmailIndex + DateIndex + LatestBatchIndex), Scan, and TransactWrite.
function createMockDynamoClient() {
  const store = {
    [TABLES.accounts]: new Map(),
    [TABLES.authSessions]: new Map(),
    [TABLES.dailyUsage]: new Map(),
    [TABLES.syncBatches]: new Map(),
  };

  function keyOf(table, item) {
    if (table === TABLES.accounts) return item.user_id;
    if (table === TABLES.authSessions) return item.token_hash;
    if (table === TABLES.dailyUsage) return `${item.user_id}#${item.date}`;
    if (table === TABLES.syncBatches) return item.batch_id;
    throw new Error(`Unknown table ${table}`);
  }

  function clone(v) {
    return v === undefined ? undefined : structuredClone(v);
  }

  function applyPut(tableName, item, condition) {
    const table = store[tableName];
    const k = keyOf(tableName, item);
    if (condition?.includes('attribute_not_exists') && table.has(k)) {
      const err = new Error('ConditionalCheckFailedException');
      err.name = 'ConditionalCheckFailedException';
      throw err;
    }
    table.set(k, clone(item));
  }

  function applyUpdate(tableName, key, expr, vals, condition) {
    const table = store[tableName];
    const k = keyOf(tableName, key);
    const existing = table.get(k);
    if (condition?.includes('attribute_exists') && !existing) {
      const err = new Error('ConditionalCheckFailedException');
      err.name = 'ConditionalCheckFailedException';
      throw err;
    }
    if (condition?.includes('revoked_at = :nullVal') && existing?.revoked_at != null) {
      const err = new Error('ConditionalCheckFailedException');
      err.name = 'ConditionalCheckFailedException';
      throw err;
    }
    const target = existing ? clone(existing) : clone(key);
    if (expr === 'SET last_login_at = :ts') {
      target.last_login_at = vals[':ts'];
    } else if (expr === 'SET revoked_at = :ts') {
      target.revoked_at = vals[':ts'];
    }
    table.set(k, target);
  }

  return {
    store,
    async send(command) {
      const name = command.constructor.name;
      const input = command.input;

      if (name === 'GetCommand') {
        const k = keyOf(input.TableName, input.Key);
        return { Item: clone(store[input.TableName].get(k)) };
      }

      if (name === 'PutCommand') {
        applyPut(input.TableName, input.Item, input.ConditionExpression);
        return {};
      }

      if (name === 'UpdateCommand') {
        applyUpdate(
          input.TableName,
          input.Key,
          input.UpdateExpression,
          input.ExpressionAttributeValues,
          input.ConditionExpression
        );
        return {};
      }

      if (name === 'ScanCommand') {
        const items = [...store[input.TableName].values()].map(clone);
        if (input.Select === 'COUNT') return { Count: items.length };
        return { Items: items };
      }

      if (name === 'QueryCommand') {
        const all = [...store[input.TableName].values()];
        const vals = input.ExpressionAttributeValues ?? {};
        let matched = [];

        if (input.IndexName === 'EmailIndex') {
          matched = all.filter((i) => i.email_lower === vals[':email']);
        } else if (input.IndexName === 'DateIndex') {
          matched = all.filter((i) => {
            if (i.entity_type !== vals[':et']) return false;
            if (vals[':start'] !== undefined && vals[':end'] !== undefined) {
              return i.date_user >= vals[':start'] && i.date_user <= vals[':end'];
            }
            return true;
          });
          matched.sort((a, b) => a.date_user.localeCompare(b.date_user));
        } else if (input.IndexName === 'LatestBatchIndex') {
          matched = all.filter((i) => i.entity_type === vals[':et']);
          matched.sort((a, b) => a.received_at.localeCompare(b.received_at));
        } else if (input.TableName === TABLES.dailyUsage) {
          matched = all.filter((i) => {
            if (i.user_id !== vals[':uid']) return false;
            if (vals[':start'] !== undefined && vals[':end'] !== undefined) {
              return i.date >= vals[':start'] && i.date <= vals[':end'];
            }
            return true;
          });
          matched.sort((a, b) => a.date.localeCompare(b.date));
        }

        if (input.ScanIndexForward === false) matched.reverse();
        if (typeof input.Limit === 'number') matched = matched.slice(0, input.Limit);
        return { Items: matched.map(clone) };
      }

      if (name === 'TransactWriteCommand') {
        // Validate all conditions first so failures are atomic.
        for (const item of input.TransactItems) {
          if (item.Put?.ConditionExpression?.includes('attribute_not_exists')) {
            const k = keyOf(item.Put.TableName, item.Put.Item);
            if (store[item.Put.TableName].has(k)) {
              const err = new Error('TransactionCanceledException');
              err.name = 'TransactionCanceledException';
              throw err;
            }
          }
        }
        for (const item of input.TransactItems) {
          if (item.Put) {
            applyPut(item.Put.TableName, item.Put.Item, item.Put.ConditionExpression);
          } else if (item.Update) {
            applyUpdate(
              item.Update.TableName,
              item.Update.Key,
              item.Update.UpdateExpression,
              item.Update.ExpressionAttributeValues,
              item.Update.ConditionExpression
            );
          }
        }
        return {};
      }

      throw new Error(`Unsupported command: ${name}`);
    },
  };
}

function createMockS3Client(objects) {
  return {
    async send(command) {
      if (command.constructor.name === 'HeadObjectCommand') {
        const entry = objects[command.input.Key];
        if (!entry) {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        return {
          ContentLength: entry.size,
          Metadata: entry.sha256 ? { sha256: entry.sha256 } : {},
          ETag: `"${entry.etag ?? 'etag-1'}"`,
        };
      }
      throw new Error(`Unsupported S3 command: ${command.constructor.name}`);
    },
  };
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('DynamoDB repository runs full auth, multi-day daily_usage sync, idempotency, and admin analytics', async () => {
  const ddb = createMockDynamoClient();
  const repo = createDynamoRepo({ client: ddb, tables: TABLES });
  const nowMs = Date.parse('2026-12-07T08:00:00.000Z'); // Dec 7 IST
  const config = loadConfig({
    DATABASE_ENGINE: 'dynamodb',
    REPORTING_TIMEZONE: 'Asia/Kolkata',
    ENABLE_DEMO_ADMIN: 'true',
  });

  // Idempotent seeding
  const admin1 = await ensureAdminAccount(repo, {
    email: 'admin@sharp.demo', password: 'Password@123', name: 'Demo Admin', country: 'India', isDemo: true, now: () => nowMs,
  });
  const admin2 = await ensureAdminAccount(repo, {
    email: 'admin@sharp.demo', password: 'Password@123', name: 'Demo Admin', country: 'India', isDemo: true, now: () => nowMs,
  });
  assert.equal(admin1.created, true);
  assert.equal(admin2.created, false);

  const sp1 = await ensureSalespersonAccount(repo, {
    userId: 'sp-in-001', email: 'aarav.mehta@sharp.demo', password: 'Password@123',
    name: 'Aarav Mehta', country: 'India', subsidiary: 'Sharp India', isDemo: true, now: () => nowMs,
  });
  const sp2 = await ensureSalespersonAccount(repo, {
    userId: 'sp-uk-001', email: 'hannah.reid@sharp.demo', password: 'Password@123',
    name: 'Hannah Reid', country: 'United Kingdom', subsidiary: 'Sharp UK', isDemo: true, now: () => nowMs,
  });
  assert.equal(sp1.created, true);
  assert.equal(sp2.created, true);

  const app = createApp({ repo, config, now: () => nowMs });

  await withServer(app, async (base) => {
    // 1. Health reports storage = dynamodb
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.storage, 'dynamodb');

    // 2. Salesperson login
    const spLogin = await (await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aarav.mehta@sharp.demo', password: 'Password@123' }),
    })).json();
    assert.equal(spLogin.status, 'ok');
    assert.equal(spLogin.data.role, 'salesperson');
    const spToken = spLogin.data.token;

    // Session item has DynamoDB TTL set
    assert.equal(ddb.store[TABLES.authSessions].size, 1);
    const storedSession = [...ddb.store[TABLES.authSessions].values()][0];
    assert.ok(storedSession.ttl_epoch > Math.floor(nowMs / 1000));

    // 3. Day 1 (2026-12-06 IST) Batch 1 + exact retry (idempotency check)
    const day1Batch1 = {
      schema_version: 1,
      batch_id: 'ddb-b1',
      device_id: 'dev-1',
      created_at: '2026-12-06T06:00:30.000Z',
      sessions: [{
        session_id: 's1', user_id: 'sp-in-001', device_id: 'dev-1',
        started_at: '2026-12-06T06:00:00.000Z', ended_at: null,
        foreground_duration_ms: 30_000, revision: 1,
      }],
      events: [
        { event_id: 'e1', session_id: 's1', event_type: 'product_view', feature: 'product', product_id: 'BP-15C', occurred_at: '2026-12-06T06:00:05.000Z', duration_ms: 0, details: {} },
        { event_id: 'e2', session_id: 's1', event_type: 'feature_opened', feature: 'view_3d', product_id: 'BP-15C', occurred_at: '2026-12-06T06:00:10.000Z', duration_ms: 0, details: {} },
        { event_id: 'e3', session_id: 's1', event_type: 'feature_duration', feature: 'view_3d', product_id: 'BP-15C', occurred_at: '2026-12-06T06:00:25.000Z', duration_ms: 15_000, details: {} },
        { event_id: 'e4', session_id: 's1', event_type: 'pdf_exported', feature: 'pdf', product_id: 'BP-15C', occurred_at: '2026-12-06T06:00:28.000Z', duration_ms: 0, details: { export_id: 'pdf-1' } },
      ],
    };
    const r1 = await (await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${spToken}` },
      body: JSON.stringify(day1Batch1),
    })).json();
    const r1Retry = await (await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${spToken}` },
      body: JSON.stringify(day1Batch1),
    })).json();
    assert.deepEqual(r1, r1Retry);

    // 4. Day 1 (2026-12-06 IST) Batch 2: Session 1 closes (+60s delta) + Session 2 (+40s)
    const day1Batch2 = {
      schema_version: 1,
      batch_id: 'ddb-b2',
      device_id: 'dev-1',
      created_at: '2026-12-06T07:05:00.000Z',
      sessions: [
        {
          session_id: 's1', user_id: 'sp-in-001', device_id: 'dev-1',
          started_at: '2026-12-06T06:00:00.000Z', ended_at: '2026-12-06T06:02:00.000Z',
          foreground_duration_ms: 90_000, revision: 2,
        },
        {
          session_id: 's2', user_id: 'sp-in-001', device_id: 'dev-1',
          started_at: '2026-12-06T07:00:00.000Z', ended_at: '2026-12-06T07:01:00.000Z',
          foreground_duration_ms: 40_000, revision: 1,
        },
      ],
      events: [
        { event_id: 'e5', session_id: 's2', event_type: 'feature_opened', feature: 'ar', product_id: 'BP-15C', occurred_at: '2026-12-06T07:00:10.000Z', duration_ms: 0, details: {} },
        { event_id: 'e6', session_id: 's2', event_type: 'feature_duration', feature: 'ar', product_id: 'BP-15C', occurred_at: '2026-12-06T07:00:35.000Z', duration_ms: 25_000, details: {} },
      ],
    };
    const r2 = await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${spToken}` },
      body: JSON.stringify(day1Batch2),
    });
    assert.equal(r2.status, 200);

    // Strictly 1 item in DailyUsageTable for Dec 6
    assert.equal(ddb.store[TABLES.dailyUsage].size, 1);
    const dec6Item = ddb.store[TABLES.dailyUsage].get('sp-in-001#2026-12-06');
    assert.equal(dec6Item.sessions_count, 2);
    assert.equal(dec6Item.foreground_ms, 130_000);
    assert.equal(dec6Item.view_3d_ms, 15_000);
    assert.equal(dec6Item.ar_ms, 25_000);
    assert.equal(dec6Item.pdf_exports, 1);
    assert.equal(dec6Item.product_views, 1);

    // 5. Day 2 (2026-12-07 IST) Batch 3 -> creates a brand-new 2nd item in DailyUsageTable!
    const day2Batch = {
      schema_version: 1,
      batch_id: 'ddb-b3',
      device_id: 'dev-1',
      created_at: '2026-12-07T06:05:00.000Z',
      sessions: [{
        session_id: 's3', user_id: 'sp-in-001', device_id: 'dev-1',
        started_at: '2026-12-07T06:00:00.000Z', ended_at: '2026-12-07T06:01:00.000Z',
        foreground_duration_ms: 50_000, revision: 1,
      }],
      events: [
        { event_id: 'e7', session_id: 's3', event_type: 'configuration_changed', feature: 'configuration', product_id: 'BP-15C', occurred_at: '2026-12-07T06:00:20.000Z', duration_ms: 0, details: { accessory_id: 'BP-DE12', action: 'add' } },
      ],
    };
    const r3 = await fetch(`${base}/sync/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${spToken}` },
      body: JSON.stringify(day2Batch),
    });
    assert.equal(r3.status, 200);

    assert.equal(ddb.store[TABLES.dailyUsage].size, 2);
    const dec7Item = ddb.store[TABLES.dailyUsage].get('sp-in-001#2026-12-07');
    assert.equal(dec7Item.sessions_count, 1);
    assert.equal(dec7Item.foreground_ms, 50_000);
    assert.equal(dec7Item.config_adds, 1);

    // 6. Admin login + analytics endpoints read directly from DynamoDB
    const adminLogin = await (await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sharp.demo', password: 'Password@123' }),
    })).json();
    const adminToken = adminLogin.data.token;

    const overview = await (await fetch(`${base}/admin/analytics/overview?period=last_7_days`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(overview.status, 'ok');
    assert.equal(overview.data.summary.total_salespersons, 2);
    assert.equal(overview.data.summary.active_salespersons, 1);
    assert.equal(overview.data.summary.sessions, 3);
    assert.equal(overview.data.summary.foreground_ms, 180_000);
    assert.equal(overview.data.summary.pdf_exports, 1);
    assert.equal(overview.data.configuration.adds, 1);
    assert.equal(overview.meta.freshness.has_synced_data, true);
    assert.ok(overview.meta.freshness.latest_batch_received_at);

    const countryIndia = await (await fetch(`${base}/admin/analytics/countries/India?period=last_7_days`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(countryIndia.status, 'ok');
    assert.equal(countryIndia.data.summary.sessions, 3);
    assert.equal(countryIndia.data.salespersons.length, 1);
    assert.equal(countryIndia.data.salespersons[0].user_id, 'sp-in-001');

    const dbStatus = await (await fetch(`${base}/database-status`)).json();
    assert.equal(dbStatus.storage, 'dynamodb');
    assert.equal(dbStatus.successfulBatches, 3);
    assert.equal(dbStatus.tables.dailyUsageRows, 2);
    assert.equal(dbStatus.lastBatch.batch_id, 'ddb-b3');

    // 7. Logout revokes token in DynamoDB
    await fetch(`${base}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${spToken}` },
    });
    const afterLogout = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${spToken}` },
    });
    assert.equal(afterLogout.status, 401);
  });
});

test('S3 model router returns presigned downloadUrl in manifest and 302 redirect on file download', async () => {
  const ddb = createMockDynamoClient();
  const repo = createDynamoRepo({ client: ddb, tables: TABLES });
  const config = loadConfig({ DATABASE_ENGINE: 'dynamodb' });

  const s3Objects = {
    'models/BP-15C/Base-Model-TU11.glb': { size: 2_500_000, sha256: 'sha-base' },
    'models/BP-15C/TRAY-DE12.glb': { size: 1_200_000, sha256: 'sha-tray' },
    'models/BP-15C/Finisher-FN15.glb': { size: 1_800_000, sha256: 'sha-finisher' },
    'models/BP-15C/Large-Capacitor-LC10.glb': { size: 900_000, sha256: 'sha-lc10' },
  };
  const s3Client = createMockS3Client(s3Objects);
  const presignUrl = async ({ bucket, key }) => `https://${bucket}.s3.ap-south-1.amazonaws.com/${key}?X-Amz-Signature=mock`;

  const app = createApp({
    repo,
    config,
    s3Client,
    s3Bucket: 'sharp-models-bucket',
    s3Prefix: 'models',
    presignUrl,
  });

  await withServer(app, async (base) => {
    const manifestRes = await fetch(`${base}/models/BP-15C/manifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.data.storage, 's3');
    assert.equal(manifest.data.allAvailable, true);
    assert.equal(manifest.data.totalFiles, 4);
    assert.equal(manifest.data.totalBytes, 6_400_000);
    assert.equal(
      manifest.data.files[0].downloadUrl,
      'https://sharp-models-bucket.s3.ap-south-1.amazonaws.com/models/BP-15C/Base-Model-TU11.glb?X-Amz-Signature=mock'
    );
    assert.equal(manifest.data.files[0].sha256, 'sha-base');

    // Direct file endpoint issues 302 redirect to S3 presigned URL
    const fileRes = await fetch(`${base}/models/BP-15C/files/Base-Model-TU11.glb`, { redirect: 'manual' });
    assert.equal(fileRes.status, 302);
    assert.equal(
      fileRes.headers.get('location'),
      'https://sharp-models-bucket.s3.ap-south-1.amazonaws.com/models/BP-15C/Base-Model-TU11.glb?X-Amz-Signature=mock'
    );

    // Unknown file returns 404
    const missingRes = await fetch(`${base}/models/BP-15C/files/nonexistent.glb`);
    assert.equal(missingRes.status, 404);
  });
});
