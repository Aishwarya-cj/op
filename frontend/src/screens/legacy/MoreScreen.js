import React, { useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, Modal, TextInput, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Card, SectionHeader, Badge, Banner } from '../../components/Common';
import { TEST_MODE } from '../../sync/syncConfig';
import { formatDateTime } from '../../utils/format';

const CONFIRM_PHRASE = 'RESET LOCAL';

export function MoreScreen({
  admin, autoSyncState, onOpenTrackingPoc, onDeveloperLocalReset, onSignOut,
}) {
  const [signingOut, setSigningOut] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  async function handleConfirmReset() {
    if (confirmText.trim() !== CONFIRM_PHRASE || resetting) return;
    setResetting(true);
    setResetError('');
    try {
      await onDeveloperLocalReset();
      setResetModalOpen(false);
      setConfirmText('');
    } catch (error) {
      setResetError(error?.message || 'Could not reset local device data.');
    } finally {
      setResetting(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title}>More & Profile</Text>
        <Text style={styles.subtitle}>Account details, sync status and developer tools</Text>
      </View>

      <Card>
        <SectionHeader title="Administrator profile" />
        <View style={styles.row}>
          <Text style={styles.label}>Name</Text>
          <Text style={styles.value}>{admin?.name || 'Admin'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Email</Text>
          <Text style={styles.value}>{admin?.email || '—'}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Role</Text>
          <Badge label={admin?.role || 'admin'} tone="accent" />
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Assigned country</Text>
          <Text style={styles.value}>{admin?.country || '—'}</Text>
        </View>
        <View style={[styles.row, styles.rowLast]}>
          <Text style={styles.label}>Analytics access</Text>
          <Text style={styles.value}>All countries (demo scope)</Text>
        </View>
      </Card>

      <Card>
        <SectionHeader
          title="Device sync policy"
          subtitle={TEST_MODE ? 'TEST MODE: 10-minute upload interval.' : 'Daily upload target: 24 hours.'}
        />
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
        <Text style={styles.note}>
          The operating system controls background task execution timing. Locally pending salesperson activity appears in Admin Analytics only after upload succeeds and you refresh the dashboard.
        </Text>
      </Card>

      <Card>
        <SectionHeader
          title="Developer / Demo tools"
          subtitle="Keep test utilities separate from the salesperson catalogue experience"
        />
        <Pressable
          onPress={onOpenTrackingPoc}
          accessibilityRole="button"
          accessibilityLabel="Open Tracking POC test screen"
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryBtnText}>Open Tracking POC</Text>
        </Pressable>

        {TEST_MODE && (
          <Pressable
            onPress={() => { setResetError(''); setConfirmText(''); setResetModalOpen(true); }}
            accessibilityRole="button"
            accessibilityLabel="Developer reset local device analytics"
            style={({ pressed }) => [styles.dangerOutlineBtn, pressed && styles.pressed]}
          >
            <Text style={styles.dangerOutlineText}>Developer Reset Local Device Data</Text>
          </Pressable>
        )}
        <Text style={styles.note}>
          Scoped developer reset clears local SQLite sessions, events, sync outbox, PDF history and rotates device ID without wiping app binaries or downloaded assets. Run backend reset afterward.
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

      <Modal
        visible={resetModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => !resetting && setResetModalOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Reset local device data?</Text>
            <Text style={styles.modalText}>
              This clears local SQLite sessions, usage events, pending sync outbox, sync control, PDF history, recent products, rotates the installation ID, and signs you out.
            </Text>
            <Text style={styles.modalText}>
              Type <Text style={styles.phrase}>{CONFIRM_PHRASE}</Text> below to confirm.
            </Text>
            {!!resetError && <Banner tone="error" title="Reset failed" message={resetError} />}
            <TextInput
              value={confirmText}
              onChangeText={setConfirmText}
              placeholder={CONFIRM_PHRASE}
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              style={styles.input}
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setResetModalOpen(false)}
                disabled={resetting}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirmReset}
                disabled={confirmText.trim() !== CONFIRM_PHRASE || resetting}
                style={[
                  styles.confirmBtn,
                  (confirmText.trim() !== CONFIRM_PHRASE || resetting) && styles.disabledBtn,
                ]}
              >
                {resetting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.confirmText}>Reset device</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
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
  secondaryBtn: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  dangerOutlineBtn: {
    marginTop: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerOutlineText: { fontSize: 13, fontWeight: '700', color: COLORS.danger },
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
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17,24,39,0.5)',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    gap: SPACING.sm,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: COLORS.text },
  modalText: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 19 },
  phrase: { fontWeight: '800', color: COLORS.danger },
  input: {
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
    marginTop: SPACING.xs,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.sm, marginTop: SPACING.md },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  cancelText: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  confirmBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.danger,
  },
  confirmText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  disabledBtn: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
});
