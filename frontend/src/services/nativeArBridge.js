import { NativeModules, Platform } from 'react-native';
import { recordNativeArSession } from '../../sessionTracking';

// Integration boundary for the native Android AR module (sharp-ar / SceneView / ARCore).
//
// Lifecycle contract when sharp-ar is linked into a native build:
// - RN AppState transitions to 'background' while the native Android AR Activity is visible.
// - Therefore, RN foreground tracking pauses automatically when AR launches, and the native
//   module measures elapsed foreground time using Android SystemClock.elapsedRealtime()
//   (monotonic clock) across onResume/onPause of the AR Activity.
// - When the AR Activity closes, launchNativeAr() persists the native elapsed duration via
//   recordNativeArSession(productId, elapsedForegroundMs) without double-counting RN time.
//
// In the current repository, NativeModules.SharpAr is absent. This bridge reports
// availability honestly and NEVER simulates AR analytics.

const SharpArNative = NativeModules?.SharpAr ?? null;

export async function getNativeArStatus(product) {
  if (Platform.OS !== 'android') {
    return {
      available: false,
      code: 'unsupported_platform',
      reason: 'Native AR (SceneView/ARCore) is only supported on Android devices.',
    };
  }
  if (!SharpArNative || typeof SharpArNative.launchAr !== 'function') {
    return {
      available: false,
      code: 'module_missing',
      reason: product?.capabilities?.nativeAr?.reason
        || 'Native AR module (sharp-ar) is not linked in this build.',
    };
  }
  if (!product?.capabilities?.nativeAr?.available) {
    return {
      available: false,
      code: 'asset_missing',
      reason: product?.capabilities?.nativeAr?.reason
        || 'Local 3D model asset required for AR is not available on this device.',
    };
  }
  if (typeof SharpArNative.checkAvailability === 'function') {
    try {
      const check = await SharpArNative.checkAvailability();
      if (!check?.supported) {
        return {
          available: false,
          code: check?.code || 'ar_unsupported',
          reason: check?.reason || 'ARCore services are not available on this device.',
        };
      }
    } catch (error) {
      return {
        available: false,
        code: 'check_failed',
        reason: error?.message || 'Could not verify AR availability.',
      };
    }
  }
  return { available: true, code: 'ready', reason: null };
}

export async function launchNativeAr({ product, selectedAccessoryIds = [] }) {
  const status = await getNativeArStatus(product);
  if (!status.available) {
    return { launched: false, ...status };
  }
  try {
    const result = await SharpArNative.launchAr({
      productId: product.id,
      accessoryIds: selectedAccessoryIds,
    });
    if (result?.status === 'permission_denied') {
      return { launched: false, code: 'permission_denied', reason: 'Camera permission is required for AR.' };
    }
    const elapsedMs = Number(result?.elapsedForegroundMs ?? 0);
    if (result?.opened) {
      await recordNativeArSession(product.id, Number.isFinite(elapsedMs) && elapsedMs >= 0 ? elapsedMs : 0);
    }
    return { launched: true, elapsedMs };
  } catch (error) {
    return {
      launched: false,
      code: 'launch_failed',
      reason: error?.message || 'Native AR failed to open.',
    };
  }
}
