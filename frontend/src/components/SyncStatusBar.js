import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, Animated, StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';

// Slim, non-blocking upload progress bar and short in-app result notification
// shown to the salesperson while an actual upload is running or right after it finishes.
export function SyncStatusBar({ uploading, notice, onDismiss }) {
  const slideAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!uploading) {
      slideAnim.stopAnimation();
      slideAnim.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(slideAnim, {
        toValue: 1,
        duration: 1100,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => { loop.stop(); };
  }, [uploading, slideAnim]);

  if (uploading) {
    const translateX = slideAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [-120, 320],
    });
    return (
      <View style={styles.progressWrap} accessibilityLiveRegion="polite">
        <View style={styles.progressRow}>
          <Text style={styles.progressText}>Syncing usage data…</Text>
        </View>
        <View style={styles.track}>
          <Animated.View style={[styles.indicator, { transform: [{ translateX }] }]} />
        </View>
      </View>
    );
  }

  if (!notice?.message) return null;

  const isSuccess = notice.kind === 'success';
  return (
    <Pressable
      onPress={onDismiss}
      accessibilityRole="alert"
      accessibilityLabel={`${notice.message} Tap to dismiss.`}
      style={[
        styles.toast,
        isSuccess ? styles.toastSuccess : styles.toastWarning,
      ]}
    >
      <View style={[styles.dot, isSuccess ? styles.dotSuccess : styles.dotWarning]} />
      <Text
        style={[styles.toastText, isSuccess ? styles.toastTextSuccess : styles.toastTextWarning]}
        numberOfLines={2}
      >
        {notice.message}
      </Text>
      <Text style={styles.dismissText}>✕</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  progressWrap: {
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  progressRow: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  progressText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  track: {
    height: 3,
    width: '100%',
    backgroundColor: COLORS.barTrack,
    overflow: 'hidden',
  },
  indicator: {
    height: '100%',
    width: 120,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.pill,
  },
  toast: {
    marginHorizontal: SPACING.md,
    marginTop: SPACING.sm,
    marginBottom: 2,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  toastSuccess: {
    backgroundColor: COLORS.successSoft,
    borderColor: COLORS.successBorder,
  },
  toastWarning: {
    backgroundColor: COLORS.warningSoft,
    borderColor: COLORS.warningBorder,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  dotSuccess: {
    backgroundColor: COLORS.success,
  },
  dotWarning: {
    backgroundColor: COLORS.warning,
  },
  toastText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  toastTextSuccess: {
    color: COLORS.success,
  },
  toastTextWarning: {
    color: COLORS.warning,
  },
  dismissText: {
    fontSize: 12,
    color: COLORS.textMuted,
    paddingLeft: 4,
  },
});
