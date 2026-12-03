import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { recordNativeArSession } from '../tracking/sessionTracking';
import { resolveModelsForAR } from '../models/modelManager';

// Integration bridge for the local Expo module `frontend/modules/sharp-ar`
// (Android SceneView / ARCore).
//
// Rules enforced:
// 1. AR ALWAYS uses local persistent model files only — never downloads over network.
// 2. If base or any selected accessory file is missing locally, returns a clear
//    download warning and does NOT launch AR or record an AR analytics session.
// 3. Measures real foreground AR time via Android SystemClock.elapsedRealtime() inside
//    PrinterArActivity and records it via recordNativeArSession() only if AR actually opened.

const SharpArNative = Platform.OS === 'android'
  ? requireOptionalNativeModule('SharpAr')
  : null;

export async function getNativeArStatus() {
  if (Platform.OS !== 'android') {
    return {
      available: false,
      code: 'unsupported_platform',
      reason: 'AR placement is only supported on ARCore-capable Android devices. 3D View remains available.',
    };
  }
  if (!SharpArNative || typeof SharpArNative.open !== 'function') {
    return {
      available: false,
      code: 'module_missing',
      reason: 'Rebuild the Android app to link the native sharp-ar module. 3D View remains available.',
    };
  }
  if (typeof SharpArNative.checkAvailability === 'function') {
    try {
      const check = await SharpArNative.checkAvailability();
      if (!check?.supported) {
        return {
          available: false,
          code: 'ar_unsupported',
          reason: 'This Android device does not support Google Play Services for AR (ARCore). 3D View remains available.',
        };
      }
    } catch (error) {
      return {
        available: false,
        code: 'check_failed',
        reason: error?.message || 'Could not verify ARCore support on this device.',
      };
    }
  }
  return { available: true, code: 'ready', reason: null };
}

export async function launchNativeAr({ product, selectedAccessoryIds = [] }) {
  // 1. Check local files FIRST (even when online; makes zero network requests).
  const localCheck = await resolveModelsForAR(product.id, selectedAccessoryIds);
  if (!localCheck.ok) {
    return {
      launched: false,
      code: localCheck.code,
      reason: localCheck.message,
    };
  }

  // 2. Check native AR module & ARCore availability on this device.
  const status = await getNativeArStatus();
  if (!status.available) {
    return { launched: false, ...status };
  }

  // 3. Launch native PrinterArActivity with local file:// URIs only.
  try {
    const result = await SharpArNative.open(localCheck.fileUris);
    const elapsedMs = Number(result?.elapsedForegroundMs ?? 0);
    if (result?.opened) {
      await recordNativeArSession(
        product.id,
        Number.isFinite(elapsedMs) && elapsedMs >= 0 ? elapsedMs : 0
      );
      return { launched: true, elapsedMs };
    }
    // Failed to open AR scene — do NOT count as an AR session.
    return {
      launched: false,
      code: 'not_opened',
      reason: 'AR camera did not start. Check camera permission and Google Play Services for AR.',
    };
  } catch (error) {
    // Launch error — do NOT count as an AR session.
    return {
      launched: false,
      code: 'launch_failed',
      reason: error?.message || 'Could not open AR on this device.',
    };
  }
}
