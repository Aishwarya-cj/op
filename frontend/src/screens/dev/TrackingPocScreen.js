import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, ScrollView, Text, Button, StyleSheet, ActivityIndicator, Modal, Pressable, BackHandler,
} from 'react-native';
import * as Crypto from 'expo-crypto';
import { syncNow, getSyncStatus, retryAfterFix } from '../../sync/syncService';
import { getLocalCounts } from '../../storage/localDatabase';
import {
  startSessionTracking, setTrackedUser, closeTrackedSession, recordProductView, open3DView, openConfiguration,
  closeFeature, pauseTrackedSession, get3DStats, getConfigurationStats, getConfigurationSelection,
  setAccessorySelected, TEST_ACCESSORIES, openHotspot, openAR, recordPdfExport,
  getHotspotStats, getARStats, getPdfStats,
} from '../../tracking/sessionTracking';
import { TEST_MODE } from '../../sync/syncConfig';
import { COLORS, RADIUS, SPACING } from '../../theme';

const PRODUCT = 'BP-51C';
const TITLES = { view_3d: '3D View', configuration: 'Configuration', hotspot: 'Hotspot', ar: 'AR' };
const HOTSPOTS = [{ id: 'control-panel', name: 'Control panel' }, { id: 'paper-output', name: 'Paper output' }];
const displayTime = (value) => (value ? new Date(value).toLocaleString() : '—');
const seconds = (value) => Math.floor((value ?? 0) / 1000);

// Isolated tracking test screen. Session tracking runs ONLY while this screen
// is mounted; leaving closes any open feature and pauses the session so admin
// dashboard browsing is never counted as salesperson catalogue usage.
export function TrackingPocScreen({ autoSyncState, onSyncSnapshot, onClose }) {
  const [counts, setCounts] = useState(autoSyncState?.counts ?? null);
  const [sync, setSync] = useState(autoSyncState?.sync ?? null);
  const [session, setSession] = useState(null);
  const [stats, setStats] = useState({});
  const [selected, setSelected] = useState([]);
  const [hotspot, setHotspot] = useState(HOTSPOTS[0].id);
  const pendingExport = useRef(null);
  const [screen, setScreen] = useState(null);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('Opening local database...');
  const [sessionError, setSessionError] = useState('');
  const actionLock = useRef(false);
  const exitingRef = useRef(false);

  const refresh = useCallback(async () => {
    const [c, s, d, config, accessories, h, ar, pdf] = await Promise.all([
      getLocalCounts(), getSyncStatus(), get3DStats(), getConfigurationStats(),
      getConfigurationSelection(PRODUCT), getHotspotStats(), getARStats(), getPdfStats(),
    ]);
    setCounts(c);
    setSync(s);
    onSyncSnapshot?.({ counts: c, sync: s });
    setStats({ view_3d: d, configuration: config, hotspot: h, ar, pdf });
    setSelected(accessories);
  }, [onSyncSnapshot]);

  useEffect(() => {
    if (autoSyncState?.counts) setCounts(autoSyncState.counts);
    if (autoSyncState?.sync) setSync(autoSyncState.sync);
  }, [autoSyncState]);

  useEffect(() => {
    let mounted = true;
    // Developer POC mode: explicitly uses the test salesperson identity only while this screen is mounted.
    setTrackedUser({ user_id: 'salesperson-001', country: 'India', subsidiary: 'Test Subsidiary' });
    const stopTracking = startSessionTracking(({ session: next, error }) => {
      if (!mounted) return;
      setSession(next);
      setSessionError(error || '');
      Promise.all([get3DStats(), getConfigurationStats(), getHotspotStats(), getARStats(), getPdfStats()])
        .then(([d, c, h, ar, pdf]) => {
          if (mounted) setStats({ view_3d: d, configuration: c, hotspot: h, ar, pdf });
        })
        .catch((e) => { if (mounted) setSessionError(e.message); });
    });

    refresh()
      .then(() => { if (mounted) setMessage('Local database ready.'); })
      .catch((e) => { if (mounted) setMessage(e.message); })
      .finally(() => { if (mounted) setBusy(false); });

    return () => {
      mounted = false;
      stopTracking();
      // Close feature, pause test session, and clear tracked user so admin browsing is never tracked.
      closeTrackedSession().catch(() => {});
    };
  }, [refresh]);

  const handleExit = useCallback(async () => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setScreen(null);
    try {
      await closeFeature();
    } catch {
      // Ignore if app is not active or no feature is open.
    }
    try {
      await pauseTrackedSession();
    } catch {
      // Ignore pause errors on exit.
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen !== null) return false; // Let Modal onRequestClose handle it.
      void handleExit();
      return true;
    });
    return () => sub.remove();
  }, [screen, handleExit]);

  async function perform(action) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch (e) {
      setMessage(`Error: ${e.message}`);
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }

  function enter(feature) {
    return perform(async () => {
      const open = {
        view_3d: open3DView,
        configuration: openConfiguration,
        ar: openAR,
        hotspot: (id) => openHotspot(id, HOTSPOTS[0].id),
      }[feature];
      setSession(await open(PRODUCT));
      if (feature === 'hotspot') setHotspot(HOTSPOTS[0].id);
      setScreen(feature);
      setMessage('Visit recorded. Foreground timing started.');
    });
  }

  function leave() {
    return perform(async () => {
      setSession(await closeFeature());
      setScreen(null);
      setMessage('Feature closed. Foreground duration saved locally.');
    });
  }

  function toggle(accessory) {
    return perform(async () => {
      const checked = !selected.includes(accessory.id);
      setSession(await setAccessorySelected(accessory.id, checked, PRODUCT));
      setMessage(`${accessory.name}: ${checked ? 'added' : 'removed'}. Activity saved locally.`);
    });
  }

  function featureCard(feature, title) {
    const value = stats[feature];
    return (
      <View style={styles.card}>
        <Text style={styles.heading}>{title}</Text>
        <Text style={styles.row}>Opens: {value?.opens ?? 0}</Text>
        <Text style={styles.row}>Saved foreground time: {seconds(value?.durationMs)} seconds</Text>
        {feature === 'configuration' && <Text style={styles.row}>Accessory changes: {value?.changes ?? 0}</Text>}
        <Text style={styles.row}>Pending feature records: {value?.pendingRecords ?? 0}</Text>
        <Button title={`Open ${title} test`} onPress={() => enter(feature)} disabled={busy || !counts} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.topBar}>
        <Pressable
          onPress={handleExit}
          accessibilityRole="button"
          accessibilityLabel="Back to Admin Analytics"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <Text style={styles.backBtnText}>← Back to Admin Analytics</Text>
        </Pressable>
      </View>

      <Text style={styles.title}>Sharp Analytics POC</Text>
      <Text style={styles.message}>
        {TEST_MODE ? 'TEST MODE: 10-minute upload interval.' : 'Daily upload target: 24 hours.'}
      </Text>
      <Text style={styles.note}>
        Records test salesperson activity (salesperson-001). OS controls background sync timing.
      </Text>

      <View style={styles.card}>
        <Text style={styles.row}>Saved sessions: {counts?.sessions ?? 0}</Text>
        <Text style={styles.row}>Saved activities: {counts?.activities ?? 0}</Text>
        <Text style={styles.row}>Pending sessions: {counts?.pendingSessions ?? 0}</Text>
        <Text style={styles.row}>Pending activities: {counts?.pendingActivities ?? 0}</Text>
        <Text style={styles.row}>Last confirmed upload: {displayTime(sync?.lastSuccessAt)}</Text>
        <Text style={styles.row}>Next upload due: {displayTime(sync?.nextDueAt)}</Text>
        <Text style={styles.row}>Pending batch: {sync?.batchId ?? 'None'}</Text>
        <Text style={styles.row}>Attempt in current cycle: {sync?.attemptsInCycle ?? 0}/4</Text>
        <Text style={styles.row}>Next retry eligible: {displayTime(sync?.nextAttemptAt)}</Text>
        {!!sync?.lastError && <Text style={styles.error}>{sync.lastError}</Text>}
      </View>

      {featureCard('view_3d', '3D View')}
      {featureCard('configuration', 'Configuration')}
      {featureCard('hotspot', 'Hotspot')}
      {featureCard('ar', 'AR')}

      <View style={styles.card}>
        <Text style={styles.heading}>PDF export tracking</Text>
        <Text style={styles.row}>Successful exports: {stats.pdf?.exports ?? 0}</Text>
        <Text style={styles.row}>Pending records: {stats.pdf?.pendingRecords ?? 0}</Text>
        <Text style={styles.row}>Simulates a completed export; this POC does not generate a PDF.</Text>
        <Button
          title="Simulate successful PDF export"
          disabled={busy || !counts}
          onPress={() => perform(async () => {
            if (!pendingExport.current) pendingExport.current = Crypto.randomUUID();
            setSession(await recordPdfExport(PRODUCT, pendingExport.current));
            pendingExport.current = null;
            setMessage('Completed PDF export recorded locally.');
          })}
        />
        <View style={styles.gap} />
        <Button
          title="Simulate cancelled / failed export"
          disabled={busy || !counts}
          onPress={() => perform(async () => {
            setMessage('Export cancelled or failed. No export activity recorded.');
          })}
        />
      </View>

      <Button
        title="Record product view"
        disabled={busy || !counts}
        onPress={() => perform(async () => {
          setSession(await recordProductView(PRODUCT));
          setMessage('Product view saved locally.');
        })}
      />
      <View style={styles.gap} />
      <Button
        title="Refresh status"
        disabled={busy}
        onPress={() => perform(async () => {
          setMessage('Status refreshed locally. No upload requested.');
        })}
      />
      <View style={styles.gap} />
      <Button
        title="Check sync"
        disabled={busy || !counts}
        onPress={() => perform(async () => {
          setMessage((await syncNow('foreground')).message);
        })}
      />
      {!!sync?.blocked && <View style={styles.gap} />}
      {!!sync?.blocked && (
        <Button
          title="Retry after correcting the reported error"
          disabled={busy}
          onPress={() => perform(async () => {
            setMessage((await retryAfterFix()).message);
          })}
        />
      )}
      {busy && <ActivityIndicator style={styles.gap} />}
      <Text style={styles.message}>{message}</Text>
      <Text style={styles.message}>Automatic sync: {autoSyncState?.message || 'Checking schedule...'}</Text>
      <Text style={styles.message}>Background: {autoSyncState?.backgroundMessage || 'Registered; OS controls execution timing.'}</Text>

      <View style={styles.card}>
        <Text style={styles.row}>Session: {session?.status ?? 'Starting...'}</Text>
        <Text style={styles.row}>Session ID: {session?.sessionId ?? '—'}</Text>
        <Text style={styles.row}>App foreground usage: {session?.seconds ?? 0} seconds</Text>
        {!!sessionError && <Text style={styles.error}>{sessionError}</Text>}
      </View>

      <Modal visible={screen !== null} animationType="slide" onRequestClose={leave}>
        <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
          <Text style={styles.title}>{TITLES[screen]} tracking test</Text>
          <Text style={styles.message}>Product: {PRODUCT}</Text>
          <Text style={styles.message}>
            This test screen records analytics. Actual catalogue features will be connected later.
          </Text>
          <View style={styles.card}>
            <Text style={styles.row}>Opens: {stats[screen]?.opens ?? 0}</Text>
            <Text style={styles.row}>Saved foreground time: {seconds(stats[screen]?.durationMs)} seconds</Text>
            <Text style={styles.row}>
              Time saves every 10 seconds and when you leave. Background time does not count.
            </Text>
          </View>
          {screen === 'hotspot' && (
            <View style={styles.card}>
              <Text style={styles.heading}>Active hotspot: {hotspot}</Text>
              {HOTSPOTS.map((item) => (
                <View key={item.id} style={styles.gap}>
                  <Button
                    title={`Open ${item.name}`}
                    disabled={busy}
                    onPress={() => perform(async () => {
                      setSession(await openHotspot(PRODUCT, item.id));
                      setHotspot(item.id);
                      setMessage(`${item.name} opened. Repeat tap on the same open hotspot does not add a visit.`);
                    })}
                  />
                </View>
              ))}
            </View>
          )}
          {screen === 'ar' && (
            <Text style={styles.message}>
              AR tracking test only. In the real app, start timing when the native AR screen is visible and stop when it closes.
            </Text>
          )}
          {screen === 'configuration' && (
            <View style={styles.card}>
              <Text style={styles.heading}>Sample accessories</Text>
              <Text style={styles.row}>
                These choices test tracking; printer compatibility rules are not applied here.
              </Text>
              {TEST_ACCESSORIES.map((accessory) => {
                const checked = selected.includes(accessory.id);
                return (
                  <Pressable
                    key={accessory.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked, disabled: busy }}
                    disabled={busy}
                    onPress={() => toggle(accessory)}
                    style={styles.accessory}
                  >
                    <Text style={styles.row}>{checked ? '☑' : '☐'} {accessory.name}</Text>
                    <Text>{accessory.id}</Text>
                  </Pressable>
                );
              })}
              <Text style={styles.row}>Recorded changes: {stats.configuration?.changes ?? 0}</Text>
            </View>
          )}
          <Text style={styles.message}>{message}</Text>
          {!!sessionError && <Text style={styles.error}>{sessionError}</Text>}
          <View style={styles.gap} />
          <Button title="Back to tracking POC" disabled={busy} onPress={leave} />
        </ScrollView>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  container: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 50 },
  topBar: { marginBottom: SPACING.md },
  backBtn: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  backBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 8, color: COLORS.text },
  heading: { fontSize: 17, fontWeight: '600', marginBottom: 12, color: COLORS.text },
  card: { backgroundColor: '#fff', padding: 16, borderRadius: 12, marginVertical: 12, borderWidth: 1, borderColor: COLORS.border },
  row: { fontSize: 14, marginBottom: 10, color: COLORS.text },
  gap: { marginTop: 12 },
  message: { marginTop: 12, fontSize: 14, color: COLORS.textSecondary },
  note: { marginTop: 4, fontSize: 12, color: COLORS.textMuted },
  accessory: { borderBottomWidth: 1, borderBottomColor: '#ddd', paddingVertical: 14 },
  error: { fontSize: 14, color: COLORS.danger, marginVertical: 8 },
  pressed: { opacity: 0.72 },
});
