import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, BackHandler, AppState, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Card, SectionHeader, Badge, Banner, EmptyState } from '../../components/Common';
import { getProductById } from '../../data/catalogue';
import { recordRecentProduct } from '../../storage/localDatabase';
import { recordProductView, getConfigurationSelection } from '../../tracking/sessionTracking';
import { getNativeArStatus, launchNativeAr } from '../../services/nativeArBridge';
import {
  getSeriesOfflineStatus, downloadSeriesForeground,
} from '../../models/modelManager';
import {
  generateConfigurationPdf, sharePdfFile, reconcilePendingPdfAnalytics,
} from '../../services/pdfExportService';

export function ProductDetailScreen({
  productId, user, onBack, onConfigure, onOpen3D, onOpenQuotes,
}) {
  const product = getProductById(productId);
  const [selectedIds, setSelectedIds] = useState([]);
  const [arStatus, setArStatus] = useState(null);
  const [offlineStatus, setOfflineStatus] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null); // { completedFiles, totalFiles, message }
  const [launchingAr, setLaunchingAr] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [lastExport, setLastExport] = useState(null);
  const [feedback, setFeedback] = useState(null); // { tone, title, message }

  // Record product_view ONCE per meaningful screen open for this productId.
  // Re-renders, accessory updates, and app foreground resumes do NOT add views.
  const recordedViewForRef = useRef(null);
  const downloadAbortRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Foreground-only: navigating away or unmounting cancels any active model download.
      downloadAbortRef.current?.abort();
      downloadAbortRef.current = null;
    };
  }, []);

  const cancelActiveDownload = useCallback(() => {
    if (downloadAbortRef.current) {
      downloadAbortRef.current.abort();
      downloadAbortRef.current = null;
    }
  }, []);

  const handleBack = useCallback(() => {
    cancelActiveDownload();
    onBack();
  }, [cancelActiveDownload, onBack]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack]);

  const refreshDiskStatus = useCallback(async () => {
    if (!product) return;
    try {
      const status = await getSeriesOfflineStatus(product.id);
      if (mountedRef.current) setOfflineStatus(status);
    } catch {
      // Ignore transient disk check errors.
    }
  }, [product]);

  // Foreground-only download guard: cancel active model transfer immediately when
  // the user locks the phone or switches to another app; recheck disk on return.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        cancelActiveDownload();
      } else {
        void refreshDiskStatus();
      }
    });
    return () => sub.remove();
  }, [cancelActiveDownload, refreshDiskStatus]);

  useEffect(() => {
    if (!product || !user?.user_id) return;
    if (recordedViewForRef.current !== product.id) {
      recordedViewForRef.current = product.id;
      recordProductView(product.id).catch(() => {});
      recordRecentProduct(user.user_id, product.id).catch(() => {});
    }
    reconcilePendingPdfAnalytics(user.user_id).catch(() => {});
  }, [product, user?.user_id]);

  const loadSelectionAndCapabilities = useCallback(async () => {
    if (!product || !user?.user_id) return;
    const [ids, ar, disk] = await Promise.all([
      getConfigurationSelection(product.id, user.user_id).catch(() => []),
      getNativeArStatus(product),
      getSeriesOfflineStatus(product.id).catch(() => null),
    ]);
    if (!mountedRef.current) return;
    setSelectedIds(ids);
    setArStatus(ar);
    setOfflineStatus(disk);
  }, [product, user?.user_id]);

  useEffect(() => {
    void loadSelectionAndCapabilities();
  }, [loadSelectionAndCapabilities]);

  if (!product) {
    return (
      <View style={styles.screen}>
        <View style={styles.topBar}>
          <Pressable onPress={handleBack} style={styles.backBtn}>
            <Text style={styles.backBtnText}>← Back</Text>
          </Pressable>
        </View>
        <View style={{ padding: SPACING.lg }}>
          <Card>
            <EmptyState title="Product not found" message="This product is no longer in the catalogue." actionLabel="Back" onAction={handleBack} />
          </Card>
        </View>
      </View>
    );
  }

  const selectedAccessories = product.accessories.filter((a) => selectedIds.includes(a.id));

  async function handleDownloadSeries() {
    if (downloading) return;
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloading(true);
    setFeedback(null);
    setDownloadProgress({
      completedFiles: offlineStatus?.verifiedCount ?? 0,
      totalFiles: product.modelFiles?.length ?? 4,
      currentFileFraction: 0,
      label: `Downloading ${product.id} · ${offlineStatus?.verifiedCount ?? 0} of ${product.modelFiles?.length ?? 4} files complete.`,
    });

    try {
      const status = await downloadSeriesForeground(product.id, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (mountedRef.current) setDownloadProgress(progress);
        },
      });
      if (!mountedRef.current) return;

      setOfflineStatus(status);
      if (status?.readyOffline) {
        setFeedback({
          tone: 'info',
          title: `${product.id} ready offline`,
          message: `All ${status.totalFiles} 3D & AR model files have been downloaded and verified on this device.`,
        });
      }
    } catch (error) {
      if (!mountedRef.current) return;
      await refreshDiskStatus();
      if (error?.code === 'cancelled' || controller.signal.aborted) {
        setFeedback({
          tone: 'warning',
          title: 'Download paused',
          message: 'Download stopped because you left the screen or app. Any completed files were kept.',
        });
      } else {
        setFeedback({
          tone: 'error',
          title: 'Download failed',
          message: error?.message || 'Could not download the BP-15C model files.',
        });
      }
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      if (mountedRef.current) {
        setDownloading(false);
        setDownloadProgress(null);
      }
    }
  }

  function handleOpen3D() {
    cancelActiveDownload();
    onOpen3D?.(product.id, selectedIds);
  }

  function handleOpenConfigure() {
    cancelActiveDownload();
    onConfigure(product.id);
  }

  async function handleLaunchAr() {
    if (launchingAr) return;
    cancelActiveDownload();
    setLaunchingAr(true);
    setFeedback(null);
    try {
      const res = await launchNativeAr({ product, selectedAccessoryIds: selectedIds });
      if (!mountedRef.current) return;
      if (!res.launched) {
        setFeedback({
          tone: 'warning',
          title: res.code === 'download_required' ? 'Offline models required for AR' : 'AR unavailable',
          message: res.reason || 'Please download the BP-15C series before opening AR.',
        });
      }
    } finally {
      if (mountedRef.current) setLaunchingAr(false);
    }
  }

  async function handleGeneratePdf() {
    if (generatingPdf) return;
    setGeneratingPdf(true);
    setFeedback(null);
    try {
      const result = await generateConfigurationPdf({
        product,
        selectedAccessories,
        salesperson: user,
      });
      setLastExport(result);
      setFeedback({
        tone: 'info',
        title: 'PDF Configuration Summary created',
        message: `Reference ${result.referenceCode} saved. Tap Share / Save PDF to open the platform share sheet.`,
      });
    } catch (error) {
      setFeedback({
        tone: 'error',
        title: 'PDF generation failed',
        message: error?.message || 'Could not generate the PDF file. No export was counted.',
      });
    } finally {
      setGeneratingPdf(false);
    }
  }

  async function handleSharePdf() {
    if (!lastExport?.fileUri) return;
    try {
      const res = await sharePdfFile(lastExport.fileUri, lastExport.referenceCode);
      if (!res.shared) {
        setFeedback({ tone: 'warning', title: 'Sharing unavailable', message: res.reason });
      }
    } catch (error) {
      setFeedback({
        tone: 'warning',
        title: 'Share sheet dismissed or failed',
        message: error?.message || 'The PDF remains saved in your Quotes tab.',
      });
    }
  }

  const totalModelFiles = offlineStatus?.totalFiles ?? product.modelFiles?.length ?? 4;
  const verifiedModelFiles = offlineStatus?.verifiedCount ?? 0;
  const isReadyOffline = Boolean(offlineStatus?.readyOffline);
  const progressFraction = downloadProgress && downloadProgress.totalFiles > 0
    ? Math.min(1, (downloadProgress.completedFiles + (downloadProgress.currentFileFraction ?? 0)) / downloadProgress.totalFiles)
    : 0;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.topBar}>
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Back to catalogue"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <Text style={styles.backBtnText}>← Back</Text>
        </Pressable>
        <Badge label={product.series} tone="neutral" />
      </View>

      <Card>
        <View style={styles.heroBox}>
          <Text style={styles.heroModel}>{product.modelNumber}</Text>
          <Text style={styles.heroSub}>
            {isReadyOffline
              ? '3D & AR models stored locally on this device'
              : 'Interactive 3D & offline Android AR supported'}
          </Text>
        </View>
        <Text style={styles.productName}>{product.name}</Text>
        <Text style={styles.category}>{product.category}</Text>
        <Text style={styles.summary}>{product.summary}</Text>

        <View style={styles.specList}>
          {product.specifications.map((spec) => (
            <View key={spec.label} style={styles.specRow}>
              <Text style={styles.specLabel}>{spec.label}</Text>
              <Text style={styles.specValue}>{spec.value}</Text>
            </View>
          ))}
        </View>
      </Card>

      {!!feedback && (
        <Banner
          tone={feedback.tone}
          title={feedback.title}
          message={feedback.message}
          actionLabel={lastExport ? 'View Quotes' : undefined}
          onAction={lastExport ? onOpenQuotes : undefined}
        />
      )}

      {/* Offline 3D & AR Series Download */}
      <Card>
        <View style={styles.rowBetween}>
          <SectionHeader
            title="Offline 3D & AR Models"
            subtitle={`Complete ${product.id} set (${totalModelFiles} GLB files: base printer + 3 accessories)`}
          />
        </View>
        <View style={styles.statusRow}>
          {isReadyOffline ? (
            <Badge label="Ready offline" tone="success" />
          ) : downloading ? (
            <Badge label="Downloading..." tone="accent" />
          ) : verifiedModelFiles > 0 ? (
            <Badge label={`${verifiedModelFiles} of ${totalModelFiles} files saved`} tone="warning" />
          ) : (
            <Badge label="Not downloaded" tone="neutral" />
          )}
        </View>

        {downloading && downloadProgress && (
          <View style={styles.progressBox}>
            <Text style={styles.progressText}>{downloadProgress.label}</Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.round(progressFraction * 100)}%` }]} />
            </View>
            <Text style={styles.progressHint}>
              Keep this screen open while downloading. Leaving the screen or locking the phone pauses the transfer.
            </Text>
          </View>
        )}

        <View style={styles.actionRow}>
          <Pressable
            onPress={handleDownloadSeries}
            disabled={downloading || isReadyOffline}
            accessibilityRole="button"
            accessibilityLabel={`Download ${product.id}`}
            style={({ pressed }) => [
              isReadyOffline ? styles.secondaryBtnInline : styles.primaryBtnInline,
              (downloading || isReadyOffline) && styles.disabledBtn,
              pressed && !downloading && !isReadyOffline && styles.pressed,
            ]}
          >
            {downloading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={isReadyOffline ? styles.secondaryBtnText : styles.primaryBtnText}>
                {isReadyOffline
                  ? `${product.id} Ready Offline`
                  : verifiedModelFiles > 0
                    ? `Resume Download ${product.id}`
                    : `Download ${product.id}`}
              </Text>
            )}
          </Pressable>

          {downloading && (
            <Pressable
              onPress={cancelActiveDownload}
              accessibilityRole="button"
              accessibilityLabel="Cancel download"
              style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
          )}
        </View>
      </Card>

      {/* 3D View */}
      <Card>
        <SectionHeader
          title="3D View"
          subtitle={
            isReadyOffline
              ? 'Loads base printer and selected accessories directly from local storage'
              : 'Uses local files when available, or previews missing files online without marking Ready offline'
          }
        />
        <Pressable
          onPress={handleOpen3D}
          accessibilityRole="button"
          accessibilityLabel={`Open 3D view for ${product.name}`}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryBtnText}>Open 3D View</Text>
        </Pressable>
      </Card>

      {/* Augmented Reality (AR) */}
      <Card>
        <SectionHeader
          title="Augmented Reality (AR)"
          subtitle="Real-world scale Android AR placement using downloaded local files only"
        />
        {arStatus && !arStatus.available && (
          <View style={styles.unavailableBox}>
            <Badge label="AR not supported on this device" tone="warning" />
            <Text style={styles.unavailableText}>
              {arStatus.reason} 3D View remains available above.
            </Text>
          </View>
        )}
        <Pressable
          onPress={handleLaunchAr}
          disabled={launchingAr}
          accessibilityRole="button"
          accessibilityLabel="Open AR view"
          style={({ pressed }) => [
            isReadyOffline ? styles.darkBtn : styles.secondaryBtnNoMargin,
            launchingAr && styles.disabledBtn,
            pressed && !launchingAr && styles.pressed,
          ]}
        >
          {launchingAr ? (
            <ActivityIndicator color={isReadyOffline ? '#FFFFFF' : COLORS.text} size="small" />
          ) : (
            <Text style={isReadyOffline ? styles.darkBtnText : styles.secondaryBtnText}>
              Open AR
            </Text>
          )}
        </Pressable>
      </Card>

      {/* Configuration */}
      <Card>
        <SectionHeader
          title="Configuration"
          subtitle={
            selectedAccessories.length > 0
              ? `${selectedAccessories.length} optional ${selectedAccessories.length === 1 ? 'accessory' : 'accessories'} selected`
              : 'Standard base configuration (no optional accessories selected)'
          }
        />
        {selectedAccessories.length > 0 && (
          <View style={styles.selectedChips}>
            {selectedAccessories.map((acc) => (
              <Badge key={acc.id} label={`${acc.name} (${acc.code})`} tone="accent" />
            ))}
          </View>
        )}
        <Pressable
          onPress={handleOpenConfigure}
          accessibilityRole="button"
          accessibilityLabel={`Configure ${product.name}`}
          style={({ pressed }) => [styles.secondaryBtnNoMargin, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryBtnText}>Configure Accessories</Text>
        </Pressable>
      </Card>

      {/* PDF Configuration Summary */}
      <Card>
        <SectionHeader
          title="PDF Configuration Summary"
          subtitle="Generate a real PDF document with selected accessories and your profile details (pricing not included)"
        />
        <Pressable
          onPress={handleGeneratePdf}
          disabled={generatingPdf}
          accessibilityRole="button"
          accessibilityLabel="Generate configuration summary PDF"
          style={({ pressed }) => [
            styles.darkBtn,
            generatingPdf && styles.disabledBtn,
            pressed && !generatingPdf && styles.pressed,
          ]}
        >
          {generatingPdf ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.darkBtnText}>Generate Configuration Summary PDF</Text>
          )}
        </Pressable>

        {lastExport && (
          <Pressable
            onPress={handleSharePdf}
            accessibilityRole="button"
            accessibilityLabel="Share or save generated PDF"
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryBtnText}>Share / Save PDF ({lastExport.referenceCode})</Text>
          </Pressable>
        )}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxl },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  backBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  backBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  heroBox: {
    height: 120,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
    padding: SPACING.md,
  },
  heroModel: { fontSize: 26, fontWeight: '900', color: COLORS.accentDark, letterSpacing: 1 },
  heroSub: { fontSize: 11, color: COLORS.textMuted, marginTop: 6, textAlign: 'center' },
  productName: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  category: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary, marginTop: 2 },
  summary: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 19, marginTop: SPACING.sm },
  specList: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 8,
  },
  specRow: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.sm },
  specLabel: { fontSize: 12, color: COLORS.textMuted },
  specValue: { fontSize: 12, fontWeight: '600', color: COLORS.text, flex: 1, textAlign: 'right' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusRow: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.sm },
  progressBox: {
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.sm,
    padding: SPACING.sm,
    marginBottom: SPACING.sm,
    gap: 6,
  },
  progressText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.border,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
  progressHint: { fontSize: 11, color: COLORS.textMuted, lineHeight: 15 },
  actionRow: { flexDirection: 'row', gap: SPACING.sm, alignItems: 'center' },
  primaryBtnInline: {
    flex: 1,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnInline: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  cancelBtn: {
    minHeight: 46,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  selectedChips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs, marginBottom: SPACING.md },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  darkBtn: {
    backgroundColor: COLORS.text,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  secondaryBtn: {
    marginTop: SPACING.sm,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnNoMargin: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  disabledBtn: { opacity: 0.55 },
  unavailableBox: { gap: SPACING.xs, marginBottom: SPACING.sm },
  unavailableText: { fontSize: 12, color: COLORS.textSecondary, lineHeight: 17 },
  pressed: { opacity: 0.75 },
});
