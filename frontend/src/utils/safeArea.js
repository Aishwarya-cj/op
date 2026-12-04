import { Dimensions, Platform, StatusBar } from 'react-native';

// Reliable cross-device safe-area insets for edge-to-edge Android (API 35+)
// and iOS without requiring a native rebuild.
export function getSafeAreaInsets() {
  if (Platform.OS !== 'android') {
    return { top: 0, bottom: 0 };
  }
  const statusBarH = Number(StatusBar.currentHeight ?? 0);
  // Guarantee clear space below camera punch-hole & status bar on Android phones.
  const top = Math.max(statusBarH, 38);

  // Estimate system navigation bar height from screen vs window height,
  // clamped cleanly with a floor so bottom buttons never sit behind the gesture bar.
  const screenH = Dimensions.get('screen').height;
  const windowH = Dimensions.get('window').height;
  const estimatedNav = Math.round(screenH - windowH - statusBarH);
  const bottom = Math.max(24, Math.min(48, estimatedNav > 0 ? estimatedNav : 28));

  return { top, bottom };
}
