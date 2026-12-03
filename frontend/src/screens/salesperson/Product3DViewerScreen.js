import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Pressable, ActivityIndicator, BackHandler, StyleSheet,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Badge, Banner } from '../../components/Common';
import { getProductById } from '../../data/catalogue';
import { open3DView, closeFeature } from '../../tracking/sessionTracking';
import { resolveModelsFor3D, loadGlbAsBase64 } from '../../models/modelManager';
import { launchNativeAr } from '../../services/nativeArBridge';
import { GLB_VIEWER_HTML } from '../../viewer/glbViewerHtml';

const BASE64_CHUNK_SIZE = 256 * 1024;

export function Product3DViewerScreen({
  productId,
  selectedAccessoryIds = [],
  onBack,
  onConfigure,
}) {
  const product = getProductById(productId);
  const webViewRef = useRef(null);
  const closedRef = useRef(false);
  const abortRef = useRef(null);

  const [webViewReady, setWebViewReady] = useState(false);
  const [loadingState, setLoadingState] = useState({ status: 'resolving', message: 'Preparing 3D models...' });
  const [sourceSummary, setSourceSummary] = useState(null); // 'local' | 'mixed' | 'remote'
  const [arFeedback, setArFeedback] = useState(null); // { tone, title, message }
  const [launchingAr, setLaunchingAr] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const selectionKey = useMemo(
    () => [...selectedAccessoryIds].sort().join(','),
    [selectedAccessoryIds]
  );

  const selectedAccessories = useMemo(() => {
    if (!product) return [];
    return product.accessories.filter((a) => selectedAccessoryIds.includes(a.id));
  }, [product, selectedAccessoryIds]);

  // Track real 3D view open and foreground time.
  useEffect(() => {
    if (!product) return undefined;
    closedRef.current = false;
    open3DView(product.id).catch(() => {});
    return () => {
      if (!closedRef.current) {
        closedRef.current = true;
        closeFeature().catch(() => {});
      }
    };
  }, [product]);

  const handleBack = useCallback(async () => {
    abortRef.current?.abort();
    if (!closedRef.current) {
      closedRef.current = true;
      try {
        await closeFeature();
      } catch {
        // Ignore if app is not active.
      }
    }
    onBack();
  }, [onBack]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      void handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack]);

  // Resolve and stream required GLBs into the offline WebGL2 WebView.
  useEffect(() => {
    if (!product || !webViewReady) return undefined;

    const controller = new AbortController();
    abortRef.current = controller;
    let active = true;

    (async () => {
      setLoadingState({ status: 'resolving', message: 'Checking local models...' });
      setSourceSummary(null);

      try {
        const resolved = await resolveModelsFor3D(product.id, selectedAccessoryIds, {
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;

        if (!resolved.ok) {
          setLoadingState({
            status: 'error',
            offlineMissing: resolved.code === 'offline_missing',
            message: resolved.message || 'Could not load 3D models.',
          });
          return;
        }

        const localCount = resolved.models.filter((m) => m.source === 'local').length;
        const remoteCount = resolved.models.length - localCount;
        setSourceSummary(
          remoteCount === 0 ? 'local' : localCount === 0 ? 'remote' : 'mixed'
        );

        webViewRef.current?.injectJavaScript('window.clearModels && window.clearModels(); true;');

        for (let i = 0; i < resolved.models.length; i += 1) {
          const model = resolved.models[i];
          if (!active || controller.signal.aborted) return;

          const verb = model.source === 'local' ? 'Loading local' : 'Fetching online';
          setLoadingState({
            status: 'loading',
            message: `${verb} ${model.label} (${i + 1} of ${resolved.models.length})...`,
          });

          const b64 = await loadGlbAsBase64(model, controller.signal);
          if (!active || controller.signal.aborted) return;

          const safeId = JSON.stringify(model.key);
          webViewRef.current?.injectJavaScript(`window.beginModel(${safeId}); true;`);
          for (let offset = 0; offset < b64.length; offset += BASE64_CHUNK_SIZE) {
            const chunk = b64.slice(offset, offset + BASE64_CHUNK_SIZE);
            webViewRef.current?.injectJavaScript(
              `window.appendModelChunk(${safeId}, ${JSON.stringify(chunk)}); true;`
            );
          }
          webViewRef.current?.injectJavaScript(`window.commitModel(${safeId}); true;`);
        }

        if (!active || controller.signal.aborted) return;
        setLoadingState({ status: 'parsing', message: 'Rendering 3D assembly...' });
        webViewRef.current?.injectJavaScript('window.finishBatch(); true;');
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setLoadingState({
          status: 'error',
          offlineMissing: false,
          message: error?.message || 'Could not load 3D models.',
        });
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [product, webViewReady, selectionKey, reloadNonce]);

  const handleWebViewMessage = useCallback((event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'ready') {
        setWebViewReady(true);
      } else if (msg.type === 'loaded') {
        setLoadingState({ status: 'ready', message: '' });
      } else if (msg.type === 'error') {
        setLoadingState({
          status: 'error',
          offlineMissing: false,
          message: msg.message || '3D viewer could not render the model.',
        });
      }
    } catch {
      // Ignore malformed messages.
    }
  }, []);

  const handleResetView = useCallback(() => {
    webViewRef.current?.injectJavaScript('window.resetCamera && window.resetCamera(); true;');
  }, []);

  const handleOpenAr = useCallback(async () => {
    if (!product || launchingAr) return;
    setLaunchingAr(true);
    setArFeedback(null);
    try {
      const res = await launchNativeAr({ product, selectedAccessoryIds });
      if (!res.launched) {
        setArFeedback({
          tone: 'warning',
          title: 'AR unavailable',
          message: res.reason || 'Please download the BP-15C series before opening AR.',
        });
      }
    } finally {
      setLaunchingAr(false);
    }
  }, [product, selectedAccessoryIds, launchingAr]);

  const handleOpenConfigure = useCallback(async () => {
    if (!product || !onConfigure) return;
    abortRef.current?.abort();
    if (!closedRef.current) {
      closedRef.current = true;
      try {
        await closeFeature();
      } catch {
        // Ignore if app is not active.
      }
    }
    onConfigure(product.id);
  }, [product, onConfigure]);

  if (!product) return null;

  const isBusy = loadingState.status === 'resolving'
    || loadingState.status === 'loading'
    || loadingState.status === 'parsing';

  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Back from 3D view"
          style={({ pressed }) => [styles.topBtn, pressed && styles.pressed]}
        >
          <Text style={styles.topBtnText}>← Back</Text>
        </Pressable>

        <View style={styles.titleWrap}>
          <Text style={styles.title} numberOfLines={1}>{product.name} · 3D</Text>
          {sourceSummary === 'local' && <Badge label="Offline files" tone="success" />}
          {sourceSummary === 'mixed' && <Badge label="Local + Online" tone="accent" />}
          {sourceSummary === 'remote' && <Badge label="Online preview" tone="neutral" />}
        </View>

        <Pressable
          onPress={handleResetView}
          accessibilityRole="button"
          accessibilityLabel="Reset 3D camera"
          style={({ pressed }) => [styles.topBtn, pressed && styles.pressed]}
        >
          <Text style={styles.topBtnText}>Reset</Text>
        </Pressable>
      </View>

      {!!arFeedback && (
        <View style={styles.bannerWrap}>
          <Banner tone={arFeedback.tone} title={arFeedback.title} message={arFeedback.message} />
        </View>
      )}

      <View style={styles.viewport}>
        <WebView
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: GLB_VIEWER_HTML }}
          onMessage={handleWebViewMessage}
          javaScriptEnabled
          domStorageEnabled={false}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          style={styles.webview}
        />

        {isBusy && (
          <View style={styles.overlay}>
            <ActivityIndicator size="large" color={COLORS.accent} />
            <Text style={styles.overlayText}>{loadingState.message}</Text>
          </View>
        )}

        {loadingState.status === 'error' && (
          <View style={styles.overlay}>
            <Text style={styles.errorTitle}>
              {loadingState.offlineMissing ? 'Offline Models Not Downloaded' : 'Unable to Load 3D View'}
            </Text>
            <Text style={styles.errorBody}>{loadingState.message}</Text>
            <View style={styles.overlayActions}>
              {!loadingState.offlineMissing && (
                <Pressable
                  onPress={() => setReloadNonce((n) => n + 1)}
                  style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.retryBtnText}>Retry</Text>
                </Pressable>
              )}
              <Pressable
                onPress={handleBack}
                style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>Back to Product</Text>
              </Pressable>
            </View>
          </View>
        )}

        {loadingState.status === 'ready' && (
          <View style={styles.gestureHint} pointerEvents="none">
            <Text style={styles.gestureHintText}>Drag to rotate · Pinch to zoom · Double-tap to reset</Text>
          </View>
        )}
      </View>

      <View style={styles.footer}>
        <View style={styles.chipRow}>
          <Badge label="Base Printer (TU11)" tone="neutral" />
          {selectedAccessories.map((acc) => (
            <Badge key={acc.id} label={acc.code} tone="accent" />
          ))}
        </View>

        <View style={styles.footerBtns}>
          {onConfigure && (
            <Pressable
              onPress={handleOpenConfigure}
              accessibilityRole="button"
              accessibilityLabel="Configure accessories"
              style={({ pressed }) => [styles.footerSecondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.footerSecondaryText}>Accessories ({selectedAccessories.length})</Text>
            </Pressable>
          )}
          <Pressable
            onPress={handleOpenAr}
            disabled={launchingAr}
            accessibilityRole="button"
            accessibilityLabel="Open current configuration in AR"
            style={({ pressed }) => [
              styles.footerPrimaryBtn,
              launchingAr && styles.disabledBtn,
              pressed && !launchingAr && styles.pressed,
            ]}
          >
            {launchingAr ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.footerPrimaryText}>Open in AR</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  topBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  topBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  titleWrap: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  title: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  bannerWrap: { paddingHorizontal: SPACING.md, paddingTop: SPACING.sm },
  viewport: { flex: 1, position: 'relative', backgroundColor: '#F1F4F8' },
  webview: { flex: 1, backgroundColor: '#F1F4F8' },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(241, 244, 248, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  overlayText: {
    marginTop: SPACING.md,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    textAlign: 'center',
  },
  errorBody: {
    marginTop: SPACING.xs,
    fontSize: 13,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  overlayActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.md,
  },
  retryBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  retryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  secondaryBtnText: { color: COLORS.text, fontSize: 13, fontWeight: '700' },
  gestureHint: {
    position: 'absolute',
    bottom: 10,
    alignSelf: 'center',
    backgroundColor: 'rgba(20, 24, 31, 0.65)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  gestureHintText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  footer: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  footerBtns: { flexDirection: 'row', gap: SPACING.sm },
  footerSecondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerSecondaryText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  footerPrimaryBtn: {
    flex: 1.2,
    minHeight: 44,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerPrimaryText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  disabledBtn: { opacity: 0.6 },
  pressed: { opacity: 0.75 },
});
