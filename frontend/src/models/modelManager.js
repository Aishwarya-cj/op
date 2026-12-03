import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { SYNC_CONFIG } from '../sync/syncConfig';
import { getProductById } from '../data/catalogue';
import { createModelStorageEngine } from './modelStorageEngine';

const engine = createModelStorageEngine({
  fs: FileSystem,
  getApiUrl: () => SYNC_CONFIG.apiUrl,
  getProduct: getProductById,
});

export const getSeriesOfflineStatus = engine.getSeriesOfflineStatus;
export const downloadSeriesForeground = engine.downloadSeriesForeground;
export const deleteSeriesModels = engine.deleteSeriesModels;
export const resolveModelsForAR = engine.resolveModelsForAR;
export const isSeriesDownloading = engine.isDownloading;

export async function resolveModelsFor3D(seriesId, selectedAccessoryIds = [], options = {}) {
  let isOnline = options.isOnline;
  if (typeof isOnline !== 'boolean') {
    const net = await NetInfo.fetch();
    isOnline = net.isConnected !== false && net.isInternetReachable !== false;
  }
  return engine.resolveModelsFor3D(seriesId, selectedAccessoryIds, { ...options, isOnline });
}

// Reads a local file:// GLB or fetches an online HTTP GLB as a base64 string for
// the WebGL2 3D viewer. Online fetches never write into persistent offline storage.
export async function loadGlbAsBase64(model, signal) {
  if (model.source === 'local') {
    return FileSystem.readAsStringAsync(model.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
  }
  const response = await fetch(model.uri, { signal });
  if (!response.ok) {
    throw new Error(`Could not fetch ${model.filename} (HTTP ${response.status}).`);
  }
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  // btoa is available globally in React Native Hermes (RN 0.88 / Expo 58).
  return globalThis.btoa(binary);
}
