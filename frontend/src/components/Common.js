import React from 'react';
import { View, Text, Image, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import { getProductImage } from '../data/productImages';
import { BackChevronIcon, BackArrowIcon, BellIcon, PeopleIcon } from './Icons';

// Exact brand wordmark from the Stitch mobile references:
// "asia" (crimson bold) + "business" (dark bold) + "solutions" (grey regular)
export function BrandWordmark({ size = 13.5 }) {
  return (
    <View style={styles.brandWrap}>
      <Text style={[styles.brandAsia, { fontSize: size }]}>asia</Text>
      <Text style={[styles.brandBusiness, { fontSize: size }]}> business</Text>
      <Text style={[styles.brandSolutions, { fontSize: size }]}> solutions</Text>
    </View>
  );
}

// Exact Stitch reference header for Catalogue & Configure Product screens:
// Left circular back button, centered "asia business solutions" wordmark,
// Right circular Notification Bell (with optional red dot) & Profile icon buttons.
export function SalesHeader({
  onBack,
  backLabel = 'Back',
  backIcon = 'chevron',
  onPressNotifications,
  hasNotificationDot = true,
  onPressProfile,
  style,
}) {
  return (
    <View style={[styles.salesHeader, style]}>
      <View style={styles.salesHeaderLeft}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            hitSlop={8}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            {backIcon === 'arrow' ? (
              <BackArrowIcon color="#1F2937" size={16} />
            ) : (
              <BackChevronIcon color="#1F2937" size={16} />
            )}
          </Pressable>
        ) : (
          <View style={styles.circleSpacer} />
        )}
      </View>

      <BrandWordmark size={13.5} />

      <View style={styles.salesHeaderRight}>
        <Pressable
          onPress={onPressNotifications}
          accessibilityRole="button"
          accessibilityLabel="Notifications and offline downloads"
          hitSlop={6}
          style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
        >
          <BellIcon color="#1F2937" size={17} hasDot={hasNotificationDot} />
        </Pressable>
        <Pressable
          onPress={onPressProfile}
          accessibilityRole="button"
          accessibilityLabel="Open profile"
          hitSlop={6}
          style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
        >
          <PeopleIcon color="#1F2937" size={17} />
        </Pressable>
      </View>
    </View>
  );
}

// Shared compact mobile top header matching the Stitch reference:
// optional circular back button, centered SHARP branding, optional right actions.
export function AppHeader({
  onBack,
  backLabel = 'Back',
  brandSuffix = 'catalogue',
  right,
  style,
}) {
  return (
    <View style={[styles.appHeader, style]}>
      <View style={styles.appHeaderSide}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            hitSlop={8}
            style={({ pressed }) => [styles.headerIconBtn, pressed && styles.pressed]}
          >
            <Text style={styles.headerBackChevron}>‹</Text>
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      <View style={styles.brandWrap}>
        <Text style={styles.brandRed}>SHARP</Text>
        <Text style={styles.brandDark}> {brandSuffix}</Text>
      </View>

      <View style={[styles.appHeaderSide, styles.appHeaderRight]}>
        {right || <View style={styles.headerSpacer} />}
      </View>
    </View>
  );
}

// Reusable real 2D Sharp MFP product image (bundled offline) for Login, Home, Catalogue, and Detail.
export function MfpIllustration({ scale = 1, productKey = 'cover' }) {
  const height = Math.round(78 * scale);
  const width = Math.round(104 * scale);
  return (
    <Image
      source={getProductImage(productKey)}
      style={{ width, height }}
      resizeMode="contain"
      accessibilityLabel="Sharp BP-15C multifunction printer"
    />
  );
}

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
  appHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: COLORS.bg,
  },
  appHeaderSide: {
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
  },
  appHeaderRight: {
    justifyContent: 'flex-end',
    gap: 8,
  },
  headerSpacer: {
    width: 34,
    height: 34,
  },
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBackChevron: {
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '600',
    color: COLORS.text,
    marginTop: -2,
  },
  brandWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  brandRed: {
    fontSize: 14,
    fontWeight: '900',
    color: COLORS.accent,
    letterSpacing: 0.6,
  },
  brandDark: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.text,
  },
  brandAsia: {
    fontWeight: '900',
    color: '#D91632',
    letterSpacing: -0.2,
  },
  brandBusiness: {
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.2,
  },
  brandSolutions: {
    fontWeight: '400',
    color: '#6B7280',
    letterSpacing: -0.1,
  },
  salesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: '#FAF8F6',
    borderBottomWidth: 1,
    borderBottomColor: '#F0EDE9',
  },
  salesHeaderLeft: {
    width: 82,
    flexDirection: 'row',
    alignItems: 'center',
  },
  salesHeaderRight: {
    width: 82,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  circleSpacer: {
    width: 36,
    height: 36,
  },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#ECE9E5',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#111827',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  // Reusable MFP vector illustration
  mfpRoot: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 3,
  },
  mfpFinisher: {
    alignItems: 'flex-end',
  },
  mfpTrayAngled: {
    width: 14,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#6B7280',
    transform: [{ rotate: '14deg' }],
    marginBottom: 4,
    marginRight: 6,
  },
  mfpFinisherBody: {
    width: 16,
    height: 42,
    borderRadius: 3,
    backgroundColor: '#5B6472',
  },
  mfpCenter: {
    width: 38,
    alignItems: 'center',
  },
  mfpScannerLid: {
    width: 36,
    height: 7,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    backgroundColor: '#374151',
    marginBottom: 2,
  },
  mfpTopBody: {
    width: 38,
    height: 18,
    borderRadius: 3,
    backgroundColor: '#1F2937',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 4,
  },
  mfpScreen: {
    width: 14,
    height: 8,
    borderRadius: 2,
    backgroundColor: '#4B5563',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 2,
  },
  mfpScreenDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: COLORS.accent,
  },
  mfpMidGap: {
    width: 34,
    height: 3,
    backgroundColor: '#111827',
  },
  mfpDrawer: {
    width: 38,
    height: 10,
    marginTop: 2,
    borderRadius: 2,
    backgroundColor: '#4B5563',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mfpHandle: {
    width: 12,
    height: 2.5,
    borderRadius: 1.5,
    backgroundColor: '#D1D5DB',
  },
  mfpLct: {
    width: 18,
    height: 28,
    borderRadius: 3,
    backgroundColor: '#5B6472',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
    shadowColor: '#111827',
    shadowOpacity: 0.03,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  sectionTitleWrap: { flex: 1 },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  sectionSubtitle: { fontSize: 12, color: COLORS.textMuted, marginTop: 2, lineHeight: 17 },
  linkBtn: { paddingVertical: 4, paddingHorizontal: 6 },
  linkBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.accent },
  metricCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    minHeight: 84,
    justifyContent: 'space-between',
  },
  metricCardAccent: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accentBorder,
  },
  metricLabel: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary, lineHeight: 16 },
  metricValue: { fontSize: 22, fontWeight: '800', color: COLORS.text, marginTop: 6 },
  metricValueAccent: { color: COLORS.accentDark },
  metricDetail: { fontSize: 11, color: COLORS.textMuted, marginTop: 4, lineHeight: 15 },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  badgeSuccess: { backgroundColor: COLORS.successSoft, borderColor: COLORS.successBorder },
  badgeAccent: { backgroundColor: COLORS.accentSoft, borderColor: COLORS.accentBorder },
  badgeWarning: { backgroundColor: COLORS.warningSoft, borderColor: COLORS.warningBorder },
  badgeNeutral: { backgroundColor: COLORS.neutralBadgeBg, borderColor: COLORS.border },
  badgeText: { fontSize: 11, fontWeight: '700' },
  badgeTextSuccess: { color: COLORS.success },
  badgeTextAccent: { color: COLORS.accent },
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
  bannerInfo: { backgroundColor: COLORS.surface, borderColor: COLORS.border },
  bannerWarning: { backgroundColor: COLORS.warningSoft, borderColor: COLORS.warningBorder },
  bannerError: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.dangerBorder },
  bannerBody: { flex: 1 },
  bannerTitle: { fontSize: 13, fontWeight: '800' },
  bannerTitleInfo: { color: COLORS.text },
  bannerTitleWarning: { color: COLORS.warning },
  bannerTitleError: { color: COLORS.danger },
  bannerMessage: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2, lineHeight: 17 },
  bannerAction: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  bannerActionText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xxl,
    paddingHorizontal: SPACING.lg,
  },
  stateBoxCompact: { paddingVertical: SPACING.lg },
  stateTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text, textAlign: 'center' },
  errorTitle: { fontSize: 15, fontWeight: '800', color: COLORS.danger, textAlign: 'center' },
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
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    minHeight: 42,
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  secondaryBtn: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1.2,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    minHeight: 42,
    justifyContent: 'center',
  },
  secondaryBtnText: { color: COLORS.text, fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
