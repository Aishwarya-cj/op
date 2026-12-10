import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { COLORS, RADIUS, SPACING } from '../theme';
import { resolveModelsFor3D, loadGlbAsBase64 } from '../models/modelManager';
import { GLB_VIEWER_HTML } from '../viewer/glbViewerHtml';

const BASE64_CHUNK_SIZE = 256 * 1024;

// Reusable offline-first live WebGL2 3D assembly preview.
// Checks local storage first for base + selected accessories, fetches only
// missing files when online (never marking Ready offline), and streams GLB
// bytes in safe chunks to the embedded WebGL2 viewer.
export const Live3DPreview = forwardRef(function Live3DPreview(
  {
    productId,
    selectedAccessoryIds = [],
    reloadKey = 0,
    onStateChange,
    onTouchStart,
    onTouchEnd,
    style,
  },
  ref
) {
  const webViewRef = useRef(null);
  const abortRef = useRef(null);
  const loadedInWebViewRef = useRef(new Set());
  const b64CacheRef = useRef(new Map());
  const prevResetKeyRef = useRef('');
  const [webViewReady, setWebViewReady] = useState(false);
  const [loadingState, setLoadingState] = useState({
    status: 'resolving',
    message: 'Preparing 3D preview...',
    offlineMissing: false,
  });
  const [retryNonce, setRetryNonce] = useState(0);

  const selectionKey = useMemo(
    () => [...selectedAccessoryIds].sort().join(','),
    [selectedAccessoryIds]
  );

  useImperativeHandle(ref, () => ({
    resetCamera: () => {
      webViewRef.current?.injectJavaScript('window.resetCamera && window.resetCamera(); true;');
    },
    abort: () => {
      abortRef.current?.abort();
    },
  }), []);

  useEffect(() => {
    if (!productId || !webViewReady) return undefined;

    const controller = new AbortController();
    abortRef.current = controller;
    let active = true;

    const resetKey = `${productId}:${reloadKey}:${retryNonce}`;
    const shouldFullReset = prevResetKeyRef.current !== resetKey;
    prevResetKeyRef.current = resetKey;
    if (shouldFullReset) {
      loadedInWebViewRef.current.clear();
      b64CacheRef.current.clear();
      webViewRef.current?.injectJavaScript('window.clearModels && window.clearModels(); true;');
    }

    (async () => {
      const isInitialLoad = loadedInWebViewRef.current.size === 0;
      if (isInitialLoad) {
        setLoadingState({ status: 'resolving', message: 'Checking local models...', offlineMissing: false });
        onStateChange?.({ status: 'loading', sourceSummary: null, dimensionsMm: null });
      }

      try {
        const resolved = await resolveModelsFor3D(productId, selectedAccessoryIds, {
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;

        if (!resolved.ok) {
          const offlineMissing = resolved.code === 'offline_missing';
          const message = resolved.message || 'Could not load 3D models.';
          setLoadingState({ status: 'error', message, offlineMissing });
          onStateChange?.({ status: 'error', offlineMissing, message, sourceSummary: null, dimensionsMm: null });
          return;
        }

        const localCount = resolved.models.filter((m) => m.source === 'local').length;
        const remoteCount = resolved.models.length - localCount;
        const sourceSummary = remoteCount === 0 ? 'local' : localCount === 0 ? 'remote' : 'mixed';
        onStateChange?.({ status: 'loading', sourceSummary, dimensionsMm: null });

        const toUpload = resolved.models.filter((m) => !loadedInWebViewRef.current.has(m.key));

        for (let i = 0; i < toUpload.length; i += 1) {
          const model = toUpload[i];
          if (!active || controller.signal.aborted) return;

          let b64 = b64CacheRef.current.get(model.key);
          if (!b64) {
            const verb = model.source === 'local' ? 'Loading' : 'Fetching';
            setLoadingState({
              status: 'loading',
              message: `${verb} ${model.label} (${i + 1}/${toUpload.length})...`,
              offlineMissing: false,
            });
            b64 = await loadGlbAsBase64(model, controller.signal);
            if (!active || controller.signal.aborted) return;
            b64CacheRef.current.set(model.key, b64);
          }

          const safeId = JSON.stringify(model.key);
          webViewRef.current?.injectJavaScript(`window.beginModel(${safeId}); true;`);
          for (let offset = 0; offset < b64.length; offset += BASE64_CHUNK_SIZE) {
            const chunk = b64.slice(offset, offset + BASE64_CHUNK_SIZE);
            webViewRef.current?.injectJavaScript(
              `window.appendModelChunk(${safeId}, ${JSON.stringify(chunk)}); true;`
            );
          }
          webViewRef.current?.injectJavaScript(`window.commitModel(${safeId}); true;`);
          loadedInWebViewRef.current.add(model.key);
        }

        if (!active || controller.signal.aborted) return;
        if (toUpload.length > 0) {
          setLoadingState({ status: 'parsing', message: 'Assembling 3D model...', offlineMissing: false });
        }
        const activeKeys = resolved.models.map((m) => m.key);
        webViewRef.current?.injectJavaScript(
          `window.applyAssembly && window.applyAssembly(${JSON.stringify(activeKeys)}); true;`
        );
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        const message = error?.message || 'Could not load 3D models.';
        setLoadingState({ status: 'error', message, offlineMissing: false });
        onStateChange?.({ status: 'error', offlineMissing: false, message, sourceSummary: null, dimensionsMm: null });
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [productId, webViewReady, selectionKey, reloadKey, retryNonce]);

  const handleMessage = useCallback((event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'ready') {
        setWebViewReady(true);
      } else if (msg.type === 'loaded') {
        setLoadingState({ status: 'ready', message: '', offlineMissing: false });
        onStateChange?.({ status: 'ready', dimensionsMm: msg.dimensionsMm ?? null });
      } else if (msg.type === 'error') {
        const message = msg.message || '3D viewer could not render the model.';
        setLoadingState({ status: 'error', message, offlineMissing: false });
        onStateChange?.({ status: 'error', message, dimensionsMm: null });
      }
    } catch {
      // Ignore malformed messages.
    }
  }, [onStateChange]);

  const isBusy = loadingState.status === 'resolving'
    || loadingState.status === 'loading'
    || loadingState.status === 'parsing';

  return (
    <View
      style={[styles.container, style]}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <WebView
        ref={webViewRef}
        originWhitelist={['*']}
        source={{ html: GLB_VIEWER_HTML }}
        onMessage={handleMessage}
        javaScriptEnabled
        domStorageEnabled={false}
        scrollEnabled={false}
        nestedScrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        style={styles.webview}
      />

      {isBusy && (
        <View style={styles.overlay}>
          <ActivityIndicator size="small" color={COLORS.accent} />
          <Text style={styles.overlayText}>{loadingState.message}</Text>
        </View>
      )}

      {loadingState.status === 'error' && (
        <View style={styles.overlay}>
          <Text style={styles.errorTitle}>
            {loadingState.offlineMissing ? 'Offline Models Not Downloaded' : '3D Preview Unavailable'}
          </Text>
          <Text style={styles.errorBody}>{loadingState.message}</Text>
          {!loadingState.offlineMissing && (
            <Pressable
              onPress={() => setRetryNonce((n) => n + 1)}
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.retryBtnText}>Retry</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  overlayText: {
    marginTop: SPACING.sm,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.text,
    textAlign: 'center',
  },
  errorBody: {
    marginTop: 4,
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
  },
  retryBtn: {
    marginTop: SPACING.sm,
    backgroundColor: COLORS.accent,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  retryBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
