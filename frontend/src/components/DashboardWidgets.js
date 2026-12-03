import React, { useState } from 'react';
import {
  View, Text, Pressable, Modal, ScrollView, TextInput, ActivityIndicator, StyleSheet,
} from 'react-native';
import {
  formatDuration, formatBarDuration, formatNumber, formatRelativeDay, getInitials,
} from '../utils/format';
import { TEST_MODE } from '../sync/syncConfig';

// Unified palette matching the Sharp Stitch mobile design system while keeping
// admin metrics, status badges, and comparison bars crisp and easy to read.
export const DASH = {
  pageBg: '#F7F6F5',
  cardBg: '#FFFFFF',
  metricBg: '#FFFFFF',
  border: '#E9E7E4',
  text: '#151922',
  textSub: '#525866',
  textMuted: '#868D9B',
  blue: '#DC1E35',
  blueDark: '#B91429',
  blueSoft: '#FDECEF',
  blueBorder: '#F7C6CE',
  green: '#147A3C',
  greenText: '#147A3C',
  greenPillBg: '#EAF7EF',
  redText: '#B91429',
  redPillBg: '#FDECEF',
  redPillBorder: '#F7C6CE',
  track: '#ECEAE8',
  avatarBg: '#FDECEF',
  avatarText: '#B91429',
};

export const PERIOD_OPTIONS = [
  { value: 'last_7_days', label: '7 days' },
  { value: 'last_30_days', label: '30 days' },
  { value: 'this_quarter', label: 'Quarter' },
  { value: 'this_year', label: 'Year' },
];

export function periodShortLabel(periodKey) {
  return PERIOD_OPTIONS.find((p) => p.value === periodKey)?.label || '30 days';
}

export function PeriodPills({ value, onChange }) {
  return (
    <View style={styles.pillsRow}>
      {PERIOD_OPTIONS.map((item) => {
        const selected = value === item.value;
        return (
          <Pressable
            key={item.value}
            onPress={() => onChange(item.value)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`Date filter ${item.label}`}
            style={({ pressed }) => [
              styles.pill,
              selected && styles.pillSelected,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.pillText, selected && styles.pillTextSelected]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function CountrySelectBox({ value, countries = [], onChange }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Country filter: ${value || 'All countries'}`}
        style={({ pressed }) => [styles.countryBox, pressed && styles.pressed]}
      >
        <Text style={styles.countryBoxText} numberOfLines={1}>
          {value || 'All countries'}
        </Text>
        <Text style={styles.countryChevrons}>⌄</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Select country</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={10}>
                <Text style={styles.sheetClose}>Close</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.sheetList}>
              <Pressable
                onPress={() => { onChange(null); setOpen(false); }}
                style={[styles.optionRow, !value && styles.optionRowSelected]}
              >
                <Text style={[styles.optionText, !value && styles.optionTextSelected]}>
                  All countries
                </Text>
                {!value && <Text style={styles.optionCheck}>✓</Text>}
              </Pressable>
              {countries.map((item) => {
                const countryName = item.value || item.country || item.label;
                const selected = value === countryName;
                return (
                  <Pressable
                    key={countryName}
                    onPress={() => { onChange(countryName); setOpen(false); }}
                    style={[styles.optionRow, selected && styles.optionRowSelected]}
                  >
                    <Text style={[styles.optionText, selected && styles.optionTextSelected]}>
                      {countryName}
                    </Text>
                    {selected && <Text style={styles.optionCheck}>✓</Text>}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

export function SummaryKpiGrid({ totalUsers = 0, avgUsageMs = 0, activeUsers = 0, inactiveUsers = 0 }) {
  return (
    <View style={styles.kpiGrid}>
      <View style={styles.kpiBox}>
        <Text style={styles.kpiLabel}>Total users</Text>
        <Text style={styles.kpiValue}>{formatNumber(totalUsers)}</Text>
      </View>
      <View style={styles.kpiBox}>
        <Text style={styles.kpiLabel}>Avg usage / user</Text>
        <Text style={styles.kpiValue}>{formatDuration(avgUsageMs ?? 0)}</Text>
      </View>
      <View style={styles.kpiBox}>
        <Text style={styles.kpiLabel}>Active</Text>
        <Text style={[styles.kpiValue, { color: DASH.greenText }]}>{formatNumber(activeUsers)}</Text>
      </View>
      <View style={styles.kpiBox}>
        <Text style={styles.kpiLabel}>Inactive</Text>
        <Text style={[styles.kpiValue, { color: DASH.redText }]}>{formatNumber(inactiveUsers)}</Text>
      </View>
    </View>
  );
}

const FEATURE_ROWS = [
  { key: 'view_3d', label: '3D view' },
  { key: 'configuration', label: 'Configuration' },
  { key: 'hotspot', label: 'Hotspot' },
  { key: 'ar', label: 'AR' },
];

export function FeatureUsageCard({ title = 'Feature usage', features = [], pdfExports = 0, detailedFormat = false }) {
  const byKey = new Map(features.map((f) => [f.key, f]));
  const durations = FEATURE_ROWS.map((r) => byKey.get(r.key)?.duration_ms ?? 0);
  const maxDuration = Math.max(0, ...durations);
  const pdfCount = Number(pdfExports ?? 0);
  // Scale PDF bar smoothly relative to activity so it matches the reference visual balance
  const pdfRatio = pdfCount > 0 ? Math.min(1, Math.max(0.12, pdfCount / Math.max(10, pdfCount * 1.4))) : 0;

  return (
    <View style={styles.sectionCard}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.featureList}>
        {FEATURE_ROWS.map(({ key, label }) => {
          const durationMs = byKey.get(key)?.duration_ms ?? 0;
          const ratio = maxDuration > 0 ? durationMs / maxDuration : 0;
          const widthPct = durationMs > 0 ? Math.max(8, Math.round(ratio * 100)) : 0;
          return (
            <View key={key} style={styles.featureRow}>
              <Text style={styles.featureLabel} numberOfLines={1}>{label}</Text>
              <View style={styles.barTrack}>
                {widthPct > 0 && (
                  <View style={[styles.barFillBlue, { width: `${widthPct}%` }]} />
                )}
              </View>
              <Text style={styles.featureValue}>
                {formatBarDuration(durationMs, { showMinutes: detailedFormat })}
              </Text>
            </View>
          );
        })}

        <View style={styles.featureRow}>
          <Text style={styles.featureLabel} numberOfLines={1}>PDF export</Text>
          <View style={styles.barTrack}>
            {pdfCount > 0 && (
              <View style={[styles.barFillBlue, { width: `${Math.round(pdfRatio * 100)}%` }]} />
            )}
          </View>
          <Text style={styles.featureValue}>{formatNumber(pdfCount)}</Text>
        </View>
      </View>
    </View>
  );
}

export function SalespersonRow({ person, isLast = false, onPress }) {
  const isActive = person.status === 'active';
  const initials = getInitials(person.name);
  const relativeDate = formatRelativeDay(person.last_activity_at || person.last_login_at);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${person.name}, ${person.country}, ${isActive ? formatDuration(person.foreground_ms) : 'Inactive'}`}
      style={({ pressed }) => [
        styles.personRow,
        !isLast && styles.personRowBorder,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials}</Text>
      </View>
      <View style={styles.personMid}>
        <Text style={styles.personName} numberOfLines={1}>{person.name}</Text>
        <Text style={styles.personSub} numberOfLines={2}>
          {person.country} · {relativeDate}
        </Text>
      </View>
      <View style={styles.personRight}>
        <View style={[styles.statusPill, isActive ? styles.statusPillActive : styles.statusPillInactive]}>
          <Text style={[styles.statusPillText, isActive ? styles.statusTextActive : styles.statusTextInactive]}>
            {isActive ? formatDuration(person.foreground_ms) : 'Inactive'}
          </Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </View>
    </Pressable>
  );
}

const CONFIRM_PHRASE = 'RESET LOCAL';

export function AdminMenuModal({
  visible, onClose, admin, onRefresh, onOpenTrackingPoc, onDeveloperLocalReset, onSignOut,
}) {
  const [confirmMode, setConfirmMode] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleReset() {
    if (confirmText.trim() !== CONFIRM_PHRASE || busy) return;
    setBusy(true);
    try {
      await onDeveloperLocalReset?.();
      setConfirmMode(false);
      setConfirmText('');
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.sheetTitle}>{admin?.name || 'Admin Analytics'}</Text>
              <Text style={styles.menuEmail}>{admin?.email || 'admin@sharp.demo'}</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={styles.sheetClose}>Close</Text>
            </Pressable>
          </View>

          {!confirmMode ? (
            <View style={styles.menuActions}>
              <Pressable
                onPress={() => { onClose(); onRefresh?.(); }}
                style={styles.menuBtn}
              >
                <Text style={styles.menuBtnText}>Refresh analytics data</Text>
              </Pressable>

              {TEST_MODE && !!onOpenTrackingPoc && (
                <Pressable
                  onPress={() => { onClose(); onOpenTrackingPoc(); }}
                  style={styles.menuBtn}
                >
                  <Text style={styles.menuBtnText}>Open Tracking POC (Developer)</Text>
                </Pressable>
              )}

              {TEST_MODE && !!onDeveloperLocalReset && (
                <Pressable
                  onPress={() => { setConfirmText(''); setConfirmMode(true); }}
                  style={styles.menuBtn}
                >
                  <Text style={[styles.menuBtnText, { color: DASH.redText }]}>
                    Reset Local Device Data (Developer)
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => { onClose(); onSignOut?.(); }}
                style={[styles.menuBtn, styles.menuBtnDanger]}
              >
                <Text style={[styles.menuBtnText, { color: DASH.redText, fontWeight: '700' }]}>
                  Sign out
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.menuActions}>
              <Text style={styles.confirmHint}>
                Type <Text style={{ fontWeight: '700', color: DASH.redText }}>{CONFIRM_PHRASE}</Text> to clear local SQLite sessions, events, sync outbox, and rotate device ID:
              </Text>
              <TextInput
                value={confirmText}
                onChangeText={setConfirmText}
                placeholder={CONFIRM_PHRASE}
                placeholderTextColor={DASH.textMuted}
                autoCapitalize="characters"
                style={styles.confirmInput}
              />
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                <Pressable
                  onPress={() => setConfirmMode(false)}
                  style={[styles.menuBtn, { flex: 1, alignItems: 'center' }]}
                >
                  <Text style={styles.menuBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={handleReset}
                  disabled={confirmText.trim() !== CONFIRM_PHRASE || busy}
                  style={[
                    styles.menuBtn,
                    styles.menuBtnDanger,
                    { flex: 1, alignItems: 'center', opacity: confirmText.trim() === CONFIRM_PHRASE ? 1 : 0.45 },
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={DASH.redText} />
                  ) : (
                    <Text style={[styles.menuBtnText, { color: DASH.redText, fontWeight: '700' }]}>
                      Confirm Reset
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
  },
  pillSelected: {
    backgroundColor: DASH.blue,
    borderColor: DASH.blue,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
    color: DASH.textSub,
  },
  pillTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  countryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
  },
  countryBoxText: {
    fontSize: 14,
    fontWeight: '500',
    color: DASH.text,
    flex: 1,
  },
  countryChevrons: {
    fontSize: 14,
    color: DASH.textSub,
    marginLeft: 8,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 12,
  },
  kpiBox: {
    width: '48.2%',
    flexGrow: 1,
    backgroundColor: DASH.metricBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: DASH.textSub,
    marginBottom: 4,
  },
  kpiValue: {
    fontSize: 22,
    fontWeight: '800',
    color: DASH.text,
  },
  sectionCard: {
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: DASH.text,
    marginBottom: 12,
  },
  featureList: {
    gap: 11,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  featureLabel: {
    width: 96,
    fontSize: 13,
    color: DASH.textSub,
  },
  barTrack: {
    flex: 1,
    height: 8,
    backgroundColor: DASH.track,
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFillBlue: {
    height: '100%',
    backgroundColor: DASH.blue,
    borderRadius: 999,
  },
  featureValue: {
    width: 50,
    fontSize: 12,
    color: DASH.textSub,
    textAlign: 'right',
    fontWeight: '500',
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 12,
  },
  personRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: DASH.border,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: DASH.avatarBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 12,
    fontWeight: '700',
    color: DASH.avatarText,
  },
  personMid: {
    flex: 1,
  },
  personName: {
    fontSize: 14,
    fontWeight: '600',
    color: DASH.text,
  },
  personSub: {
    fontSize: 12,
    color: DASH.textSub,
    marginTop: 1,
  },
  personRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusPillActive: {
    backgroundColor: DASH.greenPillBg,
  },
  statusPillInactive: {
    backgroundColor: DASH.redPillBg,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusTextActive: {
    color: DASH.greenText,
  },
  statusTextInactive: {
    color: DASH.redText,
  },
  chevron: {
    fontSize: 16,
    color: DASH.textMuted,
    marginTop: -1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.4)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: DASH.cardBg,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: '72%',
    paddingBottom: 24,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: DASH.border,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: DASH.text,
  },
  sheetClose: {
    fontSize: 14,
    fontWeight: '600',
    color: DASH.blue,
  },
  sheetList: {
    paddingHorizontal: 18,
  },
  optionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: DASH.border,
  },
  optionRowSelected: {
    backgroundColor: '#FFF5F6',
  },
  optionText: {
    fontSize: 15,
    color: DASH.text,
  },
  optionTextSelected: {
    fontWeight: '700',
    color: DASH.blueDark,
  },
  optionCheck: {
    fontSize: 15,
    fontWeight: '700',
    color: DASH.blue,
  },
  menuEmail: {
    fontSize: 12,
    color: DASH.textSub,
    marginTop: 2,
  },
  menuActions: {
    padding: 18,
    gap: 10,
  },
  menuBtn: {
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: DASH.border,
    backgroundColor: '#F9FAFB',
  },
  menuBtnDanger: {
    backgroundColor: DASH.redPillBg,
    borderColor: DASH.redPillBorder,
  },
  menuBtnText: {
    fontSize: 14,
    fontWeight: '500',
    color: DASH.text,
  },
  confirmHint: {
    fontSize: 13,
    color: DASH.textSub,
    lineHeight: 18,
  },
  confirmInput: {
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: DASH.text,
  },
  pressed: {
    opacity: 0.72,
  },
});
