import React, { useState } from 'react';
import { View, Text, Modal, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { syncNow, getSyncStatus } from '../sync/syncService';
import { getLocalCounts } from '../storage/localDatabase';
import { formatDateTime, getInitials } from '../utils/format';

// Compact slide-up account & sync sheet triggered by the header Profile icon,
// preserving salesperson identity, manual sync check, and sign-out without
// adding extra salesperson tabs or unapproved screens.
export function SalespersonAccountModal({
  visible,
  onClose,
  user,
  isOffline,
  autoSyncState,
  onSyncSnapshot,
  onSignOut,
}) {
  const [checkingSync, setCheckingSync] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  async function handleCheckSync() {
    if (checkingSync) return;
    setCheckingSync(true);
    setSyncMessage('');
    try {
      const res = await syncNow('foreground');
      const [counts, sync] = await Promise.all([
        getLocalCounts(user?.user_id),
        getSyncStatus(user?.user_id),
      ]);
      onSyncSnapshot?.({ counts, sync, message: res.message, result: res.result });
      setSyncMessage(res.message);
    } catch (error) {
      setSyncMessage(error?.message || 'Could not check sync.');
    } finally {
      setCheckingSync(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      onClose?.();
      await onSignOut?.();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.hero}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{getInitials(user?.name || 'SP')}</Text>
            </View>
            <View style={styles.heroBody}>
              <Text style={styles.name}>{user?.name || 'Salesperson'}</Text>
              <Text style={styles.email}>{user?.email || '—'}</Text>
              <Text style={styles.meta}>
                {user?.country || '—'} · {user?.subsidiary || '—'} · {isOffline ? 'Offline' : 'Online'}
              </Text>
            </View>
          </View>

          <View style={styles.statsBox}>
            <View style={styles.row}>
              <Text style={styles.label}>Pending sessions</Text>
              <Text style={styles.value}>{autoSyncState?.counts?.pendingSessions ?? 0}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Pending activities</Text>
              <Text style={styles.value}>{autoSyncState?.counts?.pendingActivities ?? 0}</Text>
            </View>
            <View style={[styles.row, styles.rowLast]}>
              <Text style={styles.label}>Last confirmed upload</Text>
              <Text style={styles.value}>
                {autoSyncState?.sync?.lastSuccessAt
                  ? formatDateTime(autoSyncState.sync.lastSuccessAt)
                  : 'None yet'}
              </Text>
            </View>
          </View>

          {!!syncMessage && <Text style={styles.syncMsg}>{syncMessage}</Text>}

          <Pressable
            onPress={handleCheckSync}
            disabled={checkingSync}
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            {checkingSync ? (
              <ActivityIndicator size="small" color="#111827" />
            ) : (
              <Text style={styles.secondaryText}>Check Sync Status</Text>
            )}
          </Pressable>

          <Pressable
            onPress={handleSignOut}
            disabled={signingOut}
            style={({ pressed }) => [styles.signOutBtn, pressed && styles.pressed]}
          >
            {signingOut ? (
              <ActivityIndicator size="small" color="#D91632" />
            ) : (
              <Text style={styles.signOutText}>Sign Out</Text>
            )}
          </Pressable>

          <Pressable onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeText}>Close</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.42)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    gap: 10,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#ECE9E5',
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FDF0F1',
    borderWidth: 1,
    borderColor: '#F6CFD4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 15, fontWeight: '800', color: '#D91632' },
  heroBody: { flex: 1 },
  name: { fontSize: 16, fontWeight: '800', color: '#111827' },
  email: { fontSize: 12, color: '#6B7280', marginTop: 1 },
  meta: { fontSize: 11, color: '#9CA3AF', marginTop: 2, fontWeight: '600' },
  statsBox: {
    backgroundColor: '#FAF8F6',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#ECE9E5',
    paddingHorizontal: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#ECE9E5',
  },
  rowLast: { borderBottomWidth: 0 },
  label: { fontSize: 12, color: '#6B7280' },
  value: { fontSize: 12, fontWeight: '700', color: '#111827' },
  syncMsg: { fontSize: 12, color: '#D91632', fontWeight: '600' },
  secondaryBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F4F3F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { fontSize: 13, fontWeight: '700', color: '#111827' },
  signOutBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FDF0F1',
    borderWidth: 1,
    borderColor: '#F6CFD4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { fontSize: 13, fontWeight: '800', color: '#D91632' },
  closeBtn: { alignItems: 'center', paddingVertical: 8 },
  closeText: { fontSize: 13, fontWeight: '700', color: '#6B7280' },
  pressed: { opacity: 0.78 },
});
