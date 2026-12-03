import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import { getDatabase } from '../storage/localDatabase';
import { SYNC_CONFIG } from './syncConfig';
import { createDailySyncEngine } from './dailySyncEngine';
import { loadAuthSession } from '../storage/authStorage';

let currentAuth = null; // { userId, token } | null

export function setSyncAuthContext(context) {
  currentAuth = context?.userId && context?.token
    ? { userId: context.userId, token: context.token }
    : null;
}

const engine = createDailySyncEngine({
  getDatabase,
  uuid: () => Crypto.randomUUID(),
  config: SYNC_CONFIG,
  canRun: (source) => (source === 'background'
    ? AppState.currentState !== 'active'
    : AppState.currentState === 'active'),
  networkAvailable: async () => {
    const state = await NetInfo.fetch();
    return state.isConnected !== false && state.isInternetReachable !== false;
  },
  getAuthContext: async () => {
    if (currentAuth) return currentAuth;
    // Background task fallback: read stored salesperson session from SecureStore.
    const stored = await loadAuthSession();
    if (stored?.role === 'salesperson' && stored?.token && stored?.account?.user_id) {
      return { userId: stored.account.user_id, token: stored.token };
    }
    return null;
  },
});

export const syncNow = engine.syncNow;
export const getSyncStatus = engine.getSyncStatus;
export const retryAfterFix = engine.retryAfterFix;
export const subscribeSyncEvents = engine.subscribeSyncEvents;
export const consumePendingSyncNotice = engine.consumePendingSyncNotice;
export const resetSyncEngineCache = engine.resetInitialized;
