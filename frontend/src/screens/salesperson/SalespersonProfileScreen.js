import React, { useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { AppHeader, Card, SectionHeader, Badge, Banner } from '../../components/Common';
import { TEST_MODE } from '../../sync/syncConfig';
import { syncNow, getSyncStatus } from '../../sync/syncService';
import { getLocalCounts } from '../../storage/localDatabase';
import { formatDateTime, getInitials } from '../../utils/format';

export function SalespersonProfileScreen({
  user, isOffline, isOfflineSession, autoSyncState, onSyncSnapshot, onSignOut,
}) {
  const [signingOut, setSigningOut] = useState(false);
  const [checkingSync, setCheckingSync] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');

  async function handleCheckSync() {
    if (checkingSync) return;
    setCheckingSync(true);
    setSyncNotice('');
    try {
      const res = await syncNow('foreground');
      const [counts, sync] = await Promise.all([
        getLocalCounts(user?.user_id),
        getSyncStatus(user?.user_id),
      ]);
      onSyncSnapshot?.({ counts, sync, message: res.message, result: res.result });
      setSyncNotice(res.message);
    } catch (error) {
      setSyncNotice(error?.message || 'Could not check sync.');
    } finally {
      setCheckingSync(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <View style={styles.screen}>
      <AppHeader
        brandSuffix="catalogue"
        right={<Badge label={isOffline ? 'Offline' : 'Online'} tone={isOffline ? 'warning' : 'success'} />}
      />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.title}>
            SALESPERSON <Text style={styles.titleRed}>PROFILE</Text>
          </Text>
        </View>

        {isOfflineSession && (
          <Banner
            tone="warning"
            title="Offline session"
            message="Using your previously authenticated profile offline. Sign in online when reconnected if your session expires."
          />
        )}

        {/* Identity Hero Card */}
        <Card>
          <View style={styles.profileHero}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{getInitials(user?.name || 'SP')}</Text>
            </View>
            <View style={styles.profileHeroBody}>
              <Text style={styles.profileName}>{user?.name || '—'}</Text>
              <Text style={styles.profileEmail}>{user?.email || '—'}</Text>
              <View style={styles.profileBadges}>
                <Badge label={user?.role || 'salesperson'} tone="accent" />
                <Badge label={user?.country || '—'} tone="neutral" />
              </View>
            </View>
          </View>

          <View style={styles.row}>
            <Text style={styles.label}>User ID</Text>
            <Text style={styles.value}>{user?.user_id || '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Assigned subsidiary</Text>
            <Text style={styles.value}>{user?.subsidiary || '—'}</Text>
          </View>
          <View style={[styles.row, styles.rowLast]}>
            <Text style={styles.label}>Last online sign-in</Text>
            <Text style={styles.value}>
              {user?.last_login_at ? formatDateTime(user.last_login_at) : 'Not available'}
            </Text>
          </View>
          <Text style={styles.note}>
            Country and subsidiary are assigned in your backend profile and cannot be altered on the device.
          </Text>
        </Card>

        {/* Usage Sync Card */}
        <Card>
          <SectionHeader
            title="Usage sync"
            subtitle={TEST_MODE ? 'TEST MODE: short upload interval enabled.' : 'Daily upload target: 24 hours.'}
          />
          <View style={styles.row}>
            <Text style={styles.label}>Pending sessions</Text>
            <Text style={styles.value}>{autoSyncState?.counts?.pendingSessions ?? 0}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Pending activities</Text>
            <Text style={styles.value}>{autoSyncState?.counts?.pendingActivities ?? 0}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Last confirmed upload</Text>
            <Text style={styles.value}>
              {autoSyncState?.sync?.lastSuccessAt
                ? formatDateTime(autoSyncState.sync.lastSuccessAt)
                : 'None yet'}
            </Text>
          </View>
          <View style={[styles.row, styles.rowLast]}>
            <Text style={styles.label}>Next upload due</Text>
            <Text style={styles.value}>
              {autoSyncState?.sync?.nextDueAt
                ? formatDateTime(autoSyncState.sync.nextDueAt)
                : '—'}
            </Text>
          </View>

          {!!syncNotice && <Text style={styles.syncNotice}>{syncNotice}</Text>}

          <Pressable
            onPress={handleCheckSync}
            disabled={checkingSync}
            accessibilityRole="button"
            accessibilityLabel="Check scheduled sync"
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            {checkingSync ? (
              <ActivityIndicator size="small" color={COLORS.text} />
            ) : (
              <Text style={styles.secondaryBtnText}>Check sync status</Text>
            )}
          </Pressable>
          <Text style={styles.note}>
            Activity saves locally immediately. Signing out closes your current session while safely preserving any unsynced records under your account.
          </Text>
        </Card>

        <Pressable
          onPress={handleSignOut}
          disabled={signingOut}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          style={({ pressed }) => [styles.signOutBtn, pressed && styles.pressed]}
        >
          {signingOut ? (
            <ActivityIndicator color={COLORS.danger} size="small" />
          ) : (
            <Text style={styles.signOutText}>SIGN OUT</Text>
          )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flex: 1 },
  content: { paddingHorizontal: SPACING.lg, paddingTop: 4, paddingBottom: SPACING.xxl },
  header: { marginBottom: SPACING.md },
  title: { fontSize: 20, fontWeight: '900', color: COLORS.text, letterSpacing: 0.3 },
  titleRed: { color: COLORS.accent },
  profileHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingBottom: 14,
    marginBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1.5,
    borderColor: COLORS.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '900', color: COLORS.accent },
  profileHeroBody: { flex: 1 },
  profileName: { fontSize: 17, fontWeight: '800', color: COLORS.text },
  profileEmail: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  profileBadges: { flexDirection: 'row', gap: 6, marginTop: 6 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  rowLast: { borderBottomWidth: 0 },
  label: { fontSize: 13, color: COLORS.textMuted },
  value: { fontSize: 13, fontWeight: '700', color: COLORS.text, textAlign: 'right', flex: 1 },
  note: { fontSize: 11, color: COLORS.textMuted, marginTop: SPACING.sm, lineHeight: 16 },
  syncNotice: { fontSize: 12, color: COLORS.accent, marginTop: SPACING.sm, fontWeight: '600' },
  secondaryBtn: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1.4,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.pill,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '800', color: COLORS.text },
  signOutBtn: {
    marginTop: SPACING.xs,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.pill,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { fontSize: 13, fontWeight: '800', color: COLORS.danger, letterSpacing: 0.5 },
  pressed: { opacity: 0.75 },
});
