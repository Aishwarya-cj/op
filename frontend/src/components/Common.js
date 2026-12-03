import React from 'react';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';

export function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionHeader({ title, subtitle, actionLabel, onAction }) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionTitleWrap}>
        <Text style={styles.sectionTitle} numberOfLines={2}>{title}</Text>
        {!!subtitle && <Text style={styles.sectionSubtitle}>{subtitle}</Text>}
      </View>
      {!!actionLabel && !!onAction && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={8}
          style={({ pressed }) => [styles.linkBtn, pressed && styles.pressed]}
        >
          <Text style={styles.linkBtnText}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function MetricCard({ label, value, detail, accent = false, style }) {
  return (
    <View
      style={[styles.metricCard, accent && styles.metricCardAccent, style]}
      accessible
      accessibilityLabel={`${label}: ${value}${detail ? `, ${detail}` : ''}`}
    >
      <Text style={styles.metricLabel} numberOfLines={2}>{label}</Text>
      <Text style={[styles.metricValue, accent && styles.metricValueAccent]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {!!detail && <Text style={styles.metricDetail} numberOfLines={2}>{detail}</Text>}
    </View>
  );
}

export function Badge({ label, tone = 'neutral' }) {
  const toneStyle = tone === 'success' ? styles.badgeSuccess
    : tone === 'accent' ? styles.badgeAccent
      : tone === 'warning' ? styles.badgeWarning
        : styles.badgeNeutral;
  const textStyle = tone === 'success' ? styles.badgeTextSuccess
    : tone === 'accent' ? styles.badgeTextAccent
      : tone === 'warning' ? styles.badgeTextWarning
        : styles.badgeTextNeutral;
  return (
    <View style={[styles.badge, toneStyle]}>
      <Text style={[styles.badgeText, textStyle]}>{label}</Text>
    </View>
  );
}

export function Banner({ tone = 'info', title, message, actionLabel, onAction }) {
  const containerStyle = tone === 'error' ? styles.bannerError
    : tone === 'warning' ? styles.bannerWarning
      : styles.bannerInfo;
  const titleStyle = tone === 'error' ? styles.bannerTitleError
    : tone === 'warning' ? styles.bannerTitleWarning
      : styles.bannerTitleInfo;
  return (
    <View style={[styles.banner, containerStyle]} accessibilityRole="alert">
      <View style={styles.bannerBody}>
        {!!title && <Text style={[styles.bannerTitle, titleStyle]}>{title}</Text>}
        {!!message && <Text style={styles.bannerMessage}>{message}</Text>}
      </View>
      {!!actionLabel && !!onAction && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={({ pressed }) => [styles.bannerAction, pressed && styles.pressed]}
        >
          <Text style={styles.bannerActionText}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function EmptyState({ title, message, actionLabel, onAction }) {
  return (
    <View style={styles.stateBox}>
      <Text style={styles.stateTitle}>{title}</Text>
      {!!message && <Text style={styles.stateMessage}>{message}</Text>}
      {!!actionLabel && !!onAction && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryBtnText}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function ErrorState({ title = 'Could not load analytics', message, onRetry, compact = false }) {
  return (
    <View style={[styles.stateBox, compact && styles.stateBoxCompact]} accessibilityRole="alert">
      <Text style={styles.errorTitle}>{title}</Text>
      <Text style={styles.stateMessage}>{message || 'Could not refresh analytics. Try again.'}</Text>
      {!!onRetry && (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Retry loading analytics"
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryBtnText}>Try again</Text>
        </Pressable>
      )}
    </View>
  );
}

export function LoadingState({ label = 'Loading analytics...' }) {
  return (
    <View style={styles.stateBox}>
      <ActivityIndicator size="small" color={COLORS.accent} />
      <Text style={[styles.stateMessage, { marginTop: SPACING.sm }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  sectionTitleWrap: { flex: 1 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  sectionSubtitle: { fontSize: 12, color: COLORS.textMuted, marginTop: 2, lineHeight: 17 },
  linkBtn: { paddingVertical: 4, paddingHorizontal: 6 },
  linkBtnText: { fontSize: 13, fontWeight: '600', color: COLORS.accent },
  metricCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    minHeight: 88,
    justifyContent: 'space-between',
  },
  metricCardAccent: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accentBorder,
  },
  metricLabel: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary, lineHeight: 16 },
  metricValue: { fontSize: 22, fontWeight: '700', color: COLORS.text, marginTop: 6 },
  metricValueAccent: { color: COLORS.accentDark },
  metricDetail: { fontSize: 11, color: COLORS.textMuted, marginTop: 4, lineHeight: 15 },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  badgeSuccess: { backgroundColor: COLORS.successSoft, borderColor: COLORS.successBorder },
  badgeAccent: { backgroundColor: COLORS.accentSoft, borderColor: COLORS.accentBorder },
  badgeWarning: { backgroundColor: COLORS.warningSoft, borderColor: COLORS.warningBorder },
  badgeNeutral: { backgroundColor: COLORS.neutralBadgeBg, borderColor: COLORS.border },
  badgeText: { fontSize: 11, fontWeight: '600' },
  badgeTextSuccess: { color: COLORS.success },
  badgeTextAccent: { color: COLORS.accentDark },
  badgeTextWarning: { color: COLORS.warning },
  badgeTextNeutral: { color: COLORS.neutralBadgeText },
  banner: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.md,
    marginBottom: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  bannerInfo: { backgroundColor: COLORS.surfaceAlt, borderColor: COLORS.border },
  bannerWarning: { backgroundColor: COLORS.warningSoft, borderColor: COLORS.warningBorder },
  bannerError: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.dangerBorder },
  bannerBody: { flex: 1 },
  bannerTitle: { fontSize: 13, fontWeight: '700' },
  bannerTitleInfo: { color: COLORS.text },
  bannerTitleWarning: { color: COLORS.warning },
  bannerTitleError: { color: COLORS.danger },
  bannerMessage: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2, lineHeight: 17 },
  bannerAction: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  bannerActionText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xxl,
    paddingHorizontal: SPACING.lg,
  },
  stateBoxCompact: { paddingVertical: SPACING.lg },
  stateTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text, textAlign: 'center' },
  errorTitle: { fontSize: 15, fontWeight: '700', color: COLORS.danger, textAlign: 'center' },
  stateMessage: {
    fontSize: 13,
    color: COLORS.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 19,
  },
  primaryBtn: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
    minHeight: 40,
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
    minHeight: 40,
    justifyContent: 'center',
  },
  secondaryBtnText: { color: COLORS.text, fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.72 },
});
