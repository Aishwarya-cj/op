// Focused sync configuration tests. Run with: cd backend && npm test
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  TEST_MODE, TEST_INTERVAL_MS, DAILY_INTERVAL_MS, SYNC_CONFIG, createSyncConfig,
} from '../../frontend/src/sync/syncConfig.js';

describe('sync interval configuration', () => {
  test('test mode uses a 10-minute upload interval while normal mode remains 24 hours', () => {
    assert.equal(TEST_INTERVAL_MS, 10 * 60 * 1000);
    assert.equal(DAILY_INTERVAL_MS, 24 * 60 * 60 * 1000);
    const testConfig = createSyncConfig(true);
    const normalConfig = createSyncConfig(false);
    assert.equal(testConfig.intervalMs, 600_000);
    assert.equal(normalConfig.intervalMs, 86_400_000);
    assert.equal(SYNC_CONFIG.intervalMs, TEST_MODE ? 600_000 : 86_400_000);
  });

  test('normal mode retry delays and recovery cooldown are preserved', () => {
    const normalConfig = createSyncConfig(false);
    assert.deepEqual(normalConfig.retryDelaysMs, [60_000, 300_000, 900_000]);
    assert.equal(normalConfig.recoveryDelayMs, 3_600_000);
  });
});
