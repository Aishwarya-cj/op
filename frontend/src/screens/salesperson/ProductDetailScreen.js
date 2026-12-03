import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, BackHandler, AppState, Alert, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import {
  AppHeader, Card, SectionHeader, Badge, Banner, EmptyState, MfpIllustration,
} from '../../components/Common';
import { getProductById } from '../../data/catalogue';
import { recordRecentProduct } from '../../storage/localDatabase';
import { recordProductView, getConfigurationSelection } from '../../tracking/sessionTracking';
import { getNativeArStatus, launchNativeAr } from '../../services/nativeArBridge';
import {
  getSeriesOfflineStatus, downloadSeriesForeground, deleteSeriesModels,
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
  const [deletingModels, setDeletingModels] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [launchingAr, setLaunchingAr] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [lastExport, setLastExport] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Record product_view ONCE per meaningful screen open for this productId.
  const recordedViewForRef = useRef(null);
  const downloadAbortRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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
        <AppHeader onBack={handleBack} backLabel="Back to catalogue" />
        <View style={{ padding: SPACING.lg }}>
          <Card>
            <EmptyState title="Product not found" message="This product is no longer in the catalogue." actionLabel="Back" onAction={handleBack} />
          </Card>
        </View>
      </View>
    );
  }

  const selectedAccessories = product.accessories.filter((a) => selectedIds.includes(a.id));
  const totalModelFiles = offlineStatus?.totalFiles ?? product.modelFiles?.length ?? 4;
  const verifiedModelFiles = offlineStatus?.verifiedCount ?? 0;
  const isReadyOffline = Boolean(offlineStatus?.readyOffline);

  async function handleDownloadSeries() {
    if (downloading) return;
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloading(true);
    setFeedback(null);
    setDownloadProgress({
      completedFiles: verifiedModelFiles,
      totalFiles: totalModelFiles,
      currentFileFraction: 0,
      label: `Downloading ${product.id} · ${verifiedModelFiles} of ${totalModelFiles} files complete.`,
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

  function handleDeleteDownloadedModels() {
    if (downloading || deletingModels) return;
    Alert.alert(
      `Delete ${product.id} models?`,
      `This removes the downloaded 3D & AR files from this device. You will need to download ${product.id} again before using AR or offline 3D.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingModels(true);
            setFeedback(null);
            try {
              const status = await deleteSeriesModels(product.id);
              if (!mountedRef.current) return;
              setOfflineStatus(status);
              setFeedback({
                tone: 'info',
                title: 'Downloaded models deleted',
                message: `Local 3D & AR model files for ${product.id} were removed from this device.`,
              });
            } catch (error) {
              if (!mountedRef.current) return;
              setFeedback({
                tone: 'error',
                title: 'Delete failed',
                message: error?.message || 'Could not delete local model files.',
              });
            } finally {
              if (mountedRef.current) setDeletingModels(false);
            }
          },
        },
      ]
    );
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

  const progressFraction = downloadProgress && downloadProgress.totalFiles > 0
    ? Math.min(1, (downloadProgress.completedFiles + (downloadProgress.currentFileFraction ?? 0)) / downloadProgress.totalFiles)
    : 0;

  return (
    <View style={styles.screen}>
      <AppHeader
        onBack={handleBack}
        backLabel="Back to catalogue"
        right={<Badge label={product.series} tone="accent" />}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Card>
          <View style={styles.heroBox}>
            <MfpIllustration scale={1.3} />
            <View style={styles.heroBadgeRow}>
              <Badge
                label={isReadyOffline ? 'Ready offline' : '3D & AR Supported'}
                tone={isReadyOffline ? 'success' : 'neutral'}
              />
            </View>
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

        {/* Primary Interactive Actions (Configure + 3D + AR) */}
        <Card>
          <SectionHeader
            title="Interactive Configurator & Preview"
            subtitle={
              selectedAccessories.length > 0
                ? `${selectedAccessories.length} optional ${selectedAccessories.length === 1 ? 'module' : 'modules'} selected`
                : 'Base configuration (tap Configure to add modules)'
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
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>CONFIGURE PRODUCT  →</Text>
          </Pressable>

          <View style={styles.dualRow}>
            <Pressable
              onPress={handleOpen3D}
              accessibilityRole="button"
              accessibilityLabel={`Open 3D view for ${product.name}`}
              style={({ pressed }) => [styles.outlineBtnHalf, pressed && styles.pressed]}
            >
              <Text style={styles.outlineBtnText}>3D VIEW</Text>
            </Pressable>

            <Pressable
              onPress={handleLaunchAr}
              disabled={launchingAr}
              accessibilityRole="button"
              accessibilityLabel="Open AR view"
              style={({ pressed }) => [
                styles.darkBtnHalf,
                launchingAr && styles.disabledBtn,
                pressed && !launchingAr && styles.pressed,
              ]}
            >
              {launchingAr ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.darkBtnText}>AR VIEW</Text>
              )}
            </Pressable>
          </View>

          {arStatus && !arStatus.available && (
            <Text style={styles.arNote}>{arStatus.reason} 3D View remains available.</Text>
          )}
        </Card>

        {/* Offline 3D & AR Series Download */}
        <Card>
          <SectionHeader
            title="Offline 3D & AR Models"
            subtitle={`Complete ${product.id} set (${totalModelFiles} GLB files: base + 3 modules)`}
          />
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
                isReadyOffline ? styles.outlineBtnFlex : styles.primaryBtnFlex,
                (downloading || isReadyOffline) && styles.disabledBtn,
                pressed && !downloading && !isReadyOffline && styles.pressed,
              ]}
            >
              {downloading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={isReadyOffline ? styles.outlineBtnText : styles.primaryBtnText}>
                  {isReadyOffline
                    ? `${product.id} Ready Offline`
                    : verifiedModelFiles > 0
                      ? `Resume Download (${verifiedModelFiles}/${totalModelFiles})`
                      : `Download All (${product.id})`}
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

          {!downloading && (isReadyOffline || verifiedModelFiles > 0) && (
            <Pressable
              onPress={handleDeleteDownloadedModels}
              disabled={deletingModels}
              accessibilityRole="button"
              accessibilityLabel={`Delete downloaded ${product.id} models`}
              style={({ pressed }) => [
                styles.deleteBtn,
                deletingModels && styles.disabledBtn,
                pressed && !deletingModels && styles.pressed,
              ]}
            >
              {deletingModels ? (
                <ActivityIndicator color={COLORS.accent} size="small" />
              ) : (
                <Text style={styles.deleteBtnText}>Delete Downloaded Models</Text>
              )}
            </Pressable>
          )}
        </Card>

        {/* PDF Configuration Summary */}
        <Card>
          <SectionHeader
            title="PDF Configuration Summary"
            subtitle="Generate a PDF document with selected modules and your profile details (pricing not included)"
          />
          <Pressable
            onPress={handleGeneratePdf}
            disabled={generatingPdf}
            accessibilityRole="button"
            accessibilityLabel="Generate configuration summary PDF"
            style={({ pressed }) => [
              styles.outlineBtnFull,
              generatingPdf && styles.disabledBtn,
              pressed && !generatingPdf && styles.pressed,
            ]}
          >
            {generatingPdf ? (
              <ActivityIndicator color={COLORS.text} size="small" />
            ) : (
              <Text style={styles.outlineBtnText}>Generate Configuration Summary PDF</Text>
            )}
          </Pressable>

          {lastExport && (
            <Pressable
              onPress={handleSharePdf}
              accessibilityRole="button"
              accessibilityLabel="Share or save generated PDF"
              style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
            >
              <Text style={styles.shareBtnText}>Share / Save PDF ({lastExport.referenceCode})</Text>
            </Pressable>
          )}
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flex: 1 },
  content: { paddingHorizontal: SPACING.lg, paddingTop: 4, paddingBottom: SPACING.xxl },
  heroBox: {
    height: 146,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
    position: 'relative',
  },
  heroBadgeRow: {
    position: 'absolute',
    top: 10,
    left: 10,
  },
  productName: { fontSize: 22, fontWeight: '900', color: COLORS.text },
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
  specValue: { fontSize: 12, fontWeight: '700', color: COLORS.text, flex: 1, textAlign: 'right' },
  selectedChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: SPACING.md },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.pill,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnFlex: {
    flex: 1,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.pill,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.4 },
  dualRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  outlineBtnHalf: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1.4,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnFlex: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  outlineBtnFull: {
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1.4,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  outlineBtnText: { fontSize: 13, fontWeight: '800', color: COLORS.text },
  darkBtnHalf: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.4 },
  arNote: { fontSize: 11, color: COLORS.textMuted, marginTop: 8, lineHeight: 16 },
  statusRow: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.sm },
  progressBox: {
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.sm,
    padding: SPACING.sm,
    marginBottom: SPACING.sm,
    gap: 6,
  },
  progressText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.border,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: COLORS.accent },
  progressHint: { fontSize: 11, color: COLORS.textMuted, lineHeight: 15 },
  actionRow: { flexDirection: 'row', gap: SPACING.sm, alignItems: 'center' },
  cancelBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  deleteBtn: {
    marginTop: SPACING.sm,
    minHeight: 40,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    backgroundColor: COLORS.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  deleteBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.danger },
  shareBtn: {
    marginTop: SPACING.sm,
    minHeight: 42,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBtnText: { fontSize: 12, fontWeight: '800', color: COLORS.accent },
  disabledBtn: { opacity: 0.55 },
  pressed: { opacity: 0.78 },
});
