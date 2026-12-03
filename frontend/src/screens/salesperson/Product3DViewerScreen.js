import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Pressable, ActivityIndicator, BackHandler, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { AppHeader, Badge, Banner } from '../../components/Common';
import { Live3DPreview } from '../../components/Live3DPreview';
import { getProductById } from '../../data/catalogue';
import { open3DView, closeFeature } from '../../tracking/sessionTracking';
import { launchNativeAr } from '../../services/nativeArBridge';

export function Product3DViewerScreen({
  productId,
  selectedAccessoryIds = [],
  onBack,
  onConfigure,
}) {
  const product = getProductById(productId);
  const previewRef = useRef(null);
  const closedRef = useRef(false);

  const [previewMeta, setPreviewMeta] = useState({ status: 'loading', sourceSummary: null });
  const [arFeedback, setArFeedback] = useState(null);
  const [launchingAr, setLaunchingAr] = useState(false);

  const selectedAccessories = useMemo(() => {
    if (!product) return [];
    return product.accessories.filter((a) => selectedAccessoryIds.includes(a.id));
  }, [product, selectedAccessoryIds]);

  // Track real 3D view open and foreground time ONCE per screen mount.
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
    previewRef.current?.abort();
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

  const handleResetView = useCallback(() => {
    previewRef.current?.resetCamera();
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
    previewRef.current?.abort();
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

  const handleStateChange = useCallback((patch) => {
    setPreviewMeta((prev) => ({
      ...prev,
      ...patch,
      sourceSummary: patch.sourceSummary !== undefined ? patch.sourceSummary : prev.sourceSummary,
    }));
  }, []);

  if (!product) return null;

  return (
    <View style={styles.screen}>
      <AppHeader
        onBack={handleBack}
        backLabel="Back from 3D view"
        brandSuffix={`${product.modelNumber} · 3D`}
        right={
          <Pressable
            onPress={handleResetView}
            accessibilityRole="button"
            accessibilityLabel="Reset 3D camera"
            style={({ pressed }) => [styles.resetPill, pressed && styles.pressed]}
          >
            <Text style={styles.resetPillText}>Reset</Text>
          </Pressable>
        }
      />

      {!!arFeedback && (
        <View style={styles.bannerWrap}>
          <Banner tone={arFeedback.tone} title={arFeedback.title} message={arFeedback.message} />
        </View>
      )}

      <View style={styles.viewport}>
        <Live3DPreview
          ref={previewRef}
          productId={product.id}
          selectedAccessoryIds={selectedAccessoryIds}
          onStateChange={handleStateChange}
          style={styles.canvas}
        />

        {previewMeta.sourceSummary && (
          <View style={styles.sourceBadge} pointerEvents="none">
            <Badge
              label={
                previewMeta.sourceSummary === 'local'
                  ? 'Offline files'
                  : previewMeta.sourceSummary === 'mixed'
                    ? 'Local + Online'
                    : 'Online preview'
              }
              tone={previewMeta.sourceSummary === 'local' ? 'success' : 'accent'}
            />
          </View>
        )}

        {previewMeta.status === 'ready' && (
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
              style={({ pressed }) => [styles.footerOutlineBtn, pressed && styles.pressed]}
            >
              <Text style={styles.footerOutlineText}>CONFIGURE ({selectedAccessories.length})</Text>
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
              <Text style={styles.footerPrimaryText}>AR VIEW</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  resetPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  resetPillText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  bannerWrap: { paddingHorizontal: SPACING.md, paddingTop: 4 },
  viewport: { flex: 1, position: 'relative' },
  canvas: { flex: 1 },
  sourceBadge: { position: 'absolute', top: 12, left: 14 },
  gestureHint: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    backgroundColor: 'rgba(21, 25, 34, 0.68)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  gestureHintText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  footer: {
    backgroundColor: COLORS.bg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    gap: SPACING.sm,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  footerBtns: { flexDirection: 'row', gap: 10 },
  footerOutlineBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.pill,
    borderWidth: 1.4,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerOutlineText: { fontSize: 12, fontWeight: '800', color: COLORS.text, letterSpacing: 0.4 },
  footerPrimaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerPrimaryText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.4 },
  disabledBtn: { opacity: 0.6 },
  pressed: { opacity: 0.78 },
});
