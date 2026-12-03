import React, { useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Card, SectionHeader, Badge, Banner } from '../../components/Common';
import { TEST_MODE } from '../../sync/syncConfig';
import { syncNow, getSyncStatus } from '../../sync/syncService';
import { getLocalCounts } from '../../storage/localDatabase';
import { formatDateTime } from '../../utils/format';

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
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title}>Profile</Text>
        <Text style={styles.subtitle}>Your server-assigned identity and sync status</Text>
      </View>

      {isOfflineSession && (
        <Banner
          tone="warning"
          title="Offline session"
          message="Using your previously authenticated profile offline. Sign in online when reconnected if your session expires."
        />
      )}

      <Card>
        <SectionHeader title="Account identity" />
        <View style={styles.row}>
          <Text style={styles.label}>Name</Text>
          <Text style={styles.value}>{user?.name || '—'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Email</Text>
          <Text style={styles.value}>{user?.email || '—'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>User ID</Text>
          <Text style={styles.value}>{user?.user_id || '—'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Role</Text>
          <Badge label={user?.role || 'salesperson'} tone="accent" />
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Assigned country</Text>
          <Text style={styles.value}>{user?.country || '—'}</Text>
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

      <Card>
        <SectionHeader
          title="Usage sync"
          subtitle={TEST_MODE ? 'TEST MODE: 10-minute upload interval.' : 'Daily upload target: 24 hours.'}
        />
        <View style={styles.row}>
          <Text style={styles.label}>Connection</Text>
          <Badge label={isOffline ? 'Offline' : 'Online'} tone={isOffline ? 'warning' : 'success'} />
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Your pending sessions</Text>
          <Text style={styles.value}>{autoSyncState?.counts?.pendingSessions ?? 0}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Your pending activities</Text>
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
          <Text style={styles.signOutText}>Sign out</Text>
        )}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxl },
  header: { marginBottom: SPACING.md },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2 },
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
  value: { fontSize: 13, fontWeight: '600', color: COLORS.text, textAlign: 'right', flex: 1 },
  note: { fontSize: 12, color: COLORS.textMuted, marginTop: SPACING.sm, lineHeight: 17 },
  syncNotice: { fontSize: 12, color: COLORS.textSecondary, marginTop: SPACING.sm, fontWeight: '500' },
  secondaryBtn: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  signOutBtn: {
    marginTop: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.md,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { fontSize: 15, fontWeight: '700', color: COLORS.danger },
  pressed: { opacity: 0.72 },
});
