import { AppState } from 'react-native';
import * as Crypto from 'expo-crypto';
import { getDatabase } from '../storage/localDatabase';
import { createSessionTracker } from './sessionEngine';

const tracker = createSessionTracker({ getDatabase, uuid: () => Crypto.randomUUID() });

// Single-listener guard: ensures navigation never registers duplicate AppState
// listeners or checkpoint timers.
let activeStop = null;

export function setTrackedUser(user) {
  tracker.setActiveUser(user);
}

export function startSessionTracking(onChange = () => {}) {
  if (activeStop) activeStop();
  let stopped = false;
  function submit(operation) {
    if (!tracker.getActiveUser()) return;
    operation().then((session) => {
      if (!stopped) onChange({ session, error: null });
    }).catch((error) => {
      console.error('Session/feature tracking failed:', error);
      if (!stopped) onChange({ session: null, error: error.message });
    });
  }
  const subscription = AppState.addEventListener('change', (state) => {
    submit(state === 'active' ? tracker.resume : tracker.pause);
  });
  const timer = setInterval(() => {
    if (AppState.currentState === 'active') submit(tracker.checkpoint);
  }, 10000);
  if (AppState.currentState === 'active') submit(tracker.resume);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    subscription.remove();
    if (activeStop === stop) activeStop = null;
  };
  activeStop = stop;
  return stop;
}

export async function closeTrackedSession() {
  if (activeStop) activeStop();
  try {
    await tracker.endSession();
  } finally {
    tracker.setActiveUser(null);
  }
}

function inForeground(operation) {
  if (AppState.currentState !== 'active') {
    return Promise.reject(new Error('Open the app before recording an activity.'));
  }
  if (!tracker.getActiveUser()) {
    return Promise.resolve(null);
  }
  return operation();
}

export const recordProductView = (id) => inForeground(() => tracker.recordProductView(id));
export const open3DView = (id) => inForeground(() => tracker.open3DView(id));
export const close3DView = () => inForeground(tracker.close3DView);
export const get3DStats = tracker.get3DStats;
export const expireTrackedSession = tracker.expire;
export const pauseTrackedSession = tracker.pause;

export { TEST_ACCESSORIES } from './sessionEngine';
export const openConfiguration = (id) => inForeground(() => tracker.openConfiguration(id));
export const closeFeature = () => inForeground(tracker.closeFeature);
export const getConfigurationStats = tracker.getConfigurationStats;
export const getConfigurationSelection = tracker.getConfigurationSelection;
export const setAccessorySelected = (id, selected, productId) =>
  inForeground(() => tracker.setAccessorySelected(id, selected, productId));

export const openHotspot = (productId, hotspotId) => inForeground(() => tracker.openHotspot(productId, hotspotId));
export const openAR = (productId) => inForeground(() => tracker.openAR(productId));
export const recordNativeArSession = (productId, elapsedMs) =>
  tracker.getActiveUser() ? tracker.recordNativeArSession(productId, elapsedMs) : Promise.resolve(null);

// Call ONLY after PDF generation/save succeeds; reuse exportId if recording is retried.
export const recordPdfExport = (productId, exportId) =>
  tracker.getActiveUser() ? tracker.recordPdfExport(productId, exportId) : Promise.resolve(null);
export const getHotspotStats = tracker.getHotspotStats;
export const getARStats = tracker.getARStats;
export const getPdfStats = tracker.getPdfStats;
