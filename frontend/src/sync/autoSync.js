import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { syncNow, getSyncStatus } from './syncService';
import { getLocalCounts } from '../storage/localDatabase';
import { SYNC_CONFIG } from './syncConfig';

export function startAutoSync(onStatus, getUserId = () => null) {
  let stopped = false;
  let running = false;
  async function attempt() {
    if (stopped || running || AppState.currentState !== 'active') return;
    running = true;
    try {
      const userId = getUserId();
      if (!userId) {
        if (!stopped) onStatus({ message: 'Waiting for salesperson sign-in.', counts: null, sync: null, result: 'idle' });
        return;
      }
      // Normally makes zero HTTP calls: the 10-min/24-hour and retry gates are local.
      const result = await syncNow('foreground');
      const counts = await getLocalCounts(userId);
      const sync = await getSyncStatus(userId);
      if (!stopped) onStatus({ message: result.message, result: result.result, counts, sync });
    } catch (error) {
      if (!stopped) onStatus({ message: `Sync check: ${error.message}`, result: 'error' });
    } finally { running = false; }
  }
  const appSubscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') void attempt();
  });
  const unsubscribeNetwork = NetInfo.addEventListener((state) => {
    if (state.isConnected === true || state.isInternetReachable === true) void attempt();
  });
  const timer = setInterval(() => { void attempt(); }, SYNC_CONFIG.checkIntervalMs);
  void attempt();
  return () => {
    stopped = true;
    clearInterval(timer);
    appSubscription.remove();
    unsubscribeNetwork();
  };
}
