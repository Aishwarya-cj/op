import {
  GetCommand, PutCommand, UpdateCommand, QueryCommand, ScanCommand, TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';

// Async repository backed by Amazon DynamoDB (4 tables defined in infra/sam/template.yaml):
//   1. AccountsTable     (PK: user_id, GSI EmailIndex on email_lower)
//   2. AuthSessionsTable (PK: token_hash, TTL on ttl_epoch)
//   3. DailyUsageTable   (PK: user_id, SK: date, GSI DateIndex on entity_type='DAILY' + date_user)
//   4. SyncBatchesTable  (PK: batch_id, GSI LatestBatchIndex on entity_type='BATCH' + received_at)

function normalizeAccount(item) {
  if (!item) return null;
  return {
    user_id: item.user_id,
    role: item.role,
    email: item.email ?? null,
    name: item.name,
    country: item.country,
    subsidiary: item.subsidiary ?? '',
    password_hash: item.password_hash ?? null,
    is_demo: item.is_demo ? 1 : 0,
    enabled: item.enabled === 0 || item.enabled === false ? 0 : 1,
    created_at: item.created_at,
    last_login_at: item.last_login_at ?? null,
  };
}

function hydrateDayItem(item) {
  if (!item) return null;
  return {
    user_id: item.user_id,
    date: item.date,
    country: item.country,
    subsidiary: item.subsidiary ?? '',
    sessions_count: Number(item.sessions_count ?? 0),
    foreground_ms: Number(item.foreground_ms ?? 0),
    view_3d_ms: Number(item.view_3d_ms ?? 0),
    view_3d_opens: Number(item.view_3d_opens ?? 0),
    config_ms: Number(item.config_ms ?? 0),
    config_opens: Number(item.config_opens ?? 0),
    config_changes: Number(item.config_changes ?? 0),
    config_adds: Number(item.config_adds ?? 0),
    config_removes: Number(item.config_removes ?? 0),
    hotspot_ms: Number(item.hotspot_ms ?? 0),
    hotspot_opens: Number(item.hotspot_opens ?? 0),
    ar_ms: Number(item.ar_ms ?? 0),
    ar_opens: Number(item.ar_opens ?? 0),
    pdf_exports: Number(item.pdf_exports ?? 0),
    product_views: Number(item.product_views ?? 0),
    products: item.products ?? {},
    accessories: item.accessories ?? {},
    hotspots: item.hotspots ?? {},
    syncState: {
      sessions: item.syncState?.sessions ?? {},
      eventIds: Array.isArray(item.syncState?.eventIds) ? item.syncState.eventIds : [],
      exportIds: Array.isArray(item.syncState?.exportIds) ? item.syncState.exportIds : [],
    },
    last_activity_at: item.last_activity_at ?? null,
    updated_at: item.updated_at,
  };
}

async function queryAll(client, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await client.send(new QueryCommand({ ...params, ExclusiveStartKey }));
    if (res.Items) items.push(...res.Items);
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function scanAll(client, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await client.send(new ScanCommand({ ...params, ExclusiveStartKey }));
    if (res.Items) items.push(...res.Items);
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

export function createDynamoRepo({ client, tables }) {
  const { accounts, authSessions, dailyUsage, syncBatches } = tables;

  return {
    kind: 'dynamodb',

    async getAccountById(userId) {
      const res = await client.send(new GetCommand({
        TableName: accounts,
        Key: { user_id: userId },
      }));
      return normalizeAccount(res.Item);
    },

    async getAccountByEmail(email, { role = null } = {}) {
      const emailLower = String(email ?? '').trim().toLowerCase();
      if (!emailLower) return null;
      const items = await queryAll(client, {
        TableName: accounts,
        IndexName: 'EmailIndex',
        KeyConditionExpression: 'email_lower = :email',
        ExpressionAttributeValues: { ':email': emailLower },
      });
      const match = role ? items.find((i) => i.role === role) : items[0];
      return normalizeAccount(match);
    },

    async listAccounts({ role = null, enabled = null, country = null, subsidiary = null } = {}) {
      const allItems = (await scanAll(client, { TableName: accounts })).map(normalizeAccount);
      return allItems.filter((a) => {
        if (role !== null && a.role !== role) return false;
        if (enabled !== null && Boolean(a.enabled) !== Boolean(enabled)) return false;
        if (country !== null && a.country !== country) return false;
        if (subsidiary !== null && a.subsidiary !== subsidiary) return false;
        return true;
      });
    },

    async putAccountIfAbsent(account) {
      const byId = await this.getAccountById(account.user_id);
      if (byId) return { created: false, user_id: byId.user_id };
      if (account.email) {
        const byEmail = await this.getAccountByEmail(account.email);
        if (byEmail) return { created: false, user_id: byEmail.user_id };
      }
      const item = {
        user_id: account.user_id,
        role: account.role,
        email: account.email ?? null,
        ...(account.email ? { email_lower: account.email.trim().toLowerCase() } : {}),
        name: account.name,
        country: account.country,
        subsidiary: account.subsidiary ?? '',
        password_hash: account.password_hash ?? null,
        is_demo: account.is_demo ? 1 : 0,
        enabled: account.enabled === 0 ? 0 : 1,
        created_at: account.created_at ?? new Date().toISOString(),
        last_login_at: account.last_login_at ?? null,
      };
      try {
        await client.send(new PutCommand({
          TableName: accounts,
          Item: item,
          ConditionExpression: 'attribute_not_exists(user_id)',
        }));
        return { created: true, user_id: account.user_id };
      } catch (error) {
        if (error?.name === 'ConditionalCheckFailedException') {
          return { created: false, user_id: account.user_id };
        }
        throw error;
      }
    },

    async createAuthSession({ token_hash, user_id, role, created_at, expires_at }) {
      const ttlEpoch = Math.floor(Date.parse(expires_at) / 1000) + 24 * 60 * 60;
      await client.send(new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: authSessions,
              Item: {
                token_hash,
                user_id,
                role,
                created_at,
                expires_at,
                revoked_at: null,
                ttl_epoch: ttlEpoch,
              },
            },
          },
          {
            Update: {
              TableName: accounts,
              Key: { user_id },
              UpdateExpression: 'SET last_login_at = :ts',
              ExpressionAttributeValues: { ':ts': created_at },
            },
          },
        ],
      }));
    },

    async getAuthSessionWithAccount(tokenHash) {
      const res = await client.send(new GetCommand({
        TableName: authSessions,
        Key: { token_hash: tokenHash },
      }));
      if (!res.Item) return null;
      const account = await this.getAccountById(res.Item.user_id);
      if (!account) return null;
      return {
        expires_at: res.Item.expires_at,
        revoked_at: res.Item.revoked_at ?? null,
        token_role: res.Item.role,
        account,
      };
    },

    async revokeAuthSession(tokenHash, revokedAt) {
      try {
        await client.send(new UpdateCommand({
          TableName: authSessions,
          Key: { token_hash: tokenHash },
          UpdateExpression: 'SET revoked_at = :ts',
          ConditionExpression: 'attribute_exists(token_hash) AND (attribute_not_exists(revoked_at) OR revoked_at = :nullVal)',
          ExpressionAttributeValues: { ':ts': revokedAt, ':nullVal': null },
        }));
      } catch (error) {
        if (error?.name !== 'ConditionalCheckFailedException') throw error;
      }
    },

    async getSyncBatch(batchId) {
      const res = await client.send(new GetCommand({
        TableName: syncBatches,
        Key: { batch_id: batchId },
      }));
      return res.Item ?? null;
    },

    async getLatestSyncBatch() {
      const res = await client.send(new QueryCommand({
        TableName: syncBatches,
        IndexName: 'LatestBatchIndex',
        KeyConditionExpression: 'entity_type = :et',
        ExpressionAttributeValues: { ':et': 'BATCH' },
        ScanIndexForward: false,
        Limit: 1,
      }));
      const item = res.Items?.[0];
      if (!item) return null;
      return { batch_id: item.batch_id, device_id: item.device_id, received_at: item.received_at };
    },

    async countSyncBatches() {
      const res = await client.send(new ScanCommand({
        TableName: syncBatches,
        Select: 'COUNT',
      }));
      return res.Count ?? 0;
    },

    async getDailyUsage(userId, date) {
      const res = await client.send(new GetCommand({
        TableName: dailyUsage,
        Key: { user_id: userId, date },
      }));
      return hydrateDayItem(res.Item);
    },

    async listDailyUsageByRange({ startDate, endDate, userId = null }) {
      if (userId) {
        const items = await queryAll(client, {
          TableName: dailyUsage,
          KeyConditionExpression: 'user_id = :uid AND #d BETWEEN :start AND :end',
          ExpressionAttributeNames: { '#d': 'date' },
          ExpressionAttributeValues: { ':uid': userId, ':start': startDate, ':end': endDate },
        });
        return items.map(hydrateDayItem);
      }
      // Single-partition GSI query covering the exact date window (no table scan!)
      const items = await queryAll(client, {
        TableName: dailyUsage,
        IndexName: 'DateIndex',
        KeyConditionExpression: 'entity_type = :et AND date_user BETWEEN :start AND :end',
        ExpressionAttributeValues: {
          ':et': 'DAILY',
          ':start': `${startDate}#`,
          ':end': `${endDate}#\uffff`,
        },
      });
      return items.map(hydrateDayItem);
    },

    async listDailyUsageAll({ userId = null } = {}) {
      if (userId) {
        const items = await queryAll(client, {
          TableName: dailyUsage,
          KeyConditionExpression: 'user_id = :uid',
          ExpressionAttributeValues: { ':uid': userId },
        });
        return items.map(hydrateDayItem);
      }
      const items = await queryAll(client, {
        TableName: dailyUsage,
        IndexName: 'DateIndex',
        KeyConditionExpression: 'entity_type = :et',
        ExpressionAttributeValues: { ':et': 'DAILY' },
      });
      return items.map(hydrateDayItem);
    },

    async saveBatchAndDaysAtomic({ batch, days }) {
      const transactItems = [
        ...days.map((d) => ({
          Put: {
            TableName: dailyUsage,
            Item: {
              user_id: d.user_id,
              date: d.date,
              entity_type: 'DAILY',
              date_user: `${d.date}#${d.user_id}`,
              country: d.country,
              subsidiary: d.subsidiary ?? '',
              sessions_count: d.sessions_count,
              foreground_ms: d.foreground_ms,
              view_3d_ms: d.view_3d_ms,
              view_3d_opens: d.view_3d_opens,
              config_ms: d.config_ms,
              config_opens: d.config_opens,
              config_changes: d.config_changes,
              config_adds: d.config_adds,
              config_removes: d.config_removes,
              hotspot_ms: d.hotspot_ms,
              hotspot_opens: d.hotspot_opens,
              ar_ms: d.ar_ms,
              ar_opens: d.ar_opens,
              pdf_exports: d.pdf_exports,
              product_views: d.product_views,
              products: d.products ?? {},
              accessories: d.accessories ?? {},
              hotspots: d.hotspots ?? {},
              syncState: d.syncState ?? { sessions: {}, eventIds: [], exportIds: [] },
              last_activity_at: d.last_activity_at ?? null,
              updated_at: d.updated_at,
            },
          },
        })),
        {
          Put: {
            TableName: syncBatches,
            Item: {
              batch_id: batch.batch_id,
              entity_type: 'BATCH',
              device_id: batch.device_id,
              payload_sha256: batch.payload_sha256,
              received_at: batch.received_at,
              response_json: batch.response_json,
            },
            ConditionExpression: 'attribute_not_exists(batch_id)',
          },
        },
      ];

      try {
        await client.send(new TransactWriteCommand({ TransactItems: transactItems }));
      } catch (error) {
        if (error?.name === 'TransactionCanceledException') {
          const err = new Error('Batch ID already committed.');
          err.code = 'BATCH_CONFLICT';
          throw err;
        }
        throw error;
      }
    },

    async getStatus() {
      const [allAccounts, dayCount, batchCount] = await Promise.all([
        this.listAccounts(),
        client.send(new ScanCommand({ TableName: dailyUsage, Select: 'COUNT' })).then((r) => r.Count ?? 0),
        this.countSyncBatches(),
      ]);
      return {
        storage: 'dynamodb',
        accounts: allAccounts.length,
        salespersons: allAccounts.filter((a) => a.role === 'salesperson').length,
        admins: allAccounts.filter((a) => a.role === 'admin').length,
        dailyUsageRows: dayCount,
        syncBatches: batchCount,
      };
    },
  };
}
