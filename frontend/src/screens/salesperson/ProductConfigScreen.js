import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Image, ScrollView, Pressable, ActivityIndicator, BackHandler, AppState,
  Modal, Alert, useWindowDimensions, StyleSheet,
} from 'react-native';
import { getProductById } from '../../data/catalogue';
import { getProductImage } from '../../data/productImages';
import {
  openConfiguration, closeFeature, getConfigurationSelection, setAccessorySelected, recordProductView,
} from '../../tracking/sessionTracking';
import { recordRecentProduct } from '../../storage/localDatabase';
import { generateConfigurationPdf, sharePdfFile, reconcilePendingPdfAnalytics } from '../../services/pdfExportService';
import { launchNativeAr } from '../../services/nativeArBridge';
import {
  getSeriesOfflineStatus, downloadSeriesForeground, deleteSeriesModels,
} from '../../models/modelManager';
import { Live3DPreview } from '../../components/Live3DPreview';
import { SalesHeader } from '../../components/Common';
import { Cube3DIcon, ArGogglesIcon, ExpandCornersIcon, DownloadIcon, TrashIcon } from '../../components/Icons';

const UI = {
  bg: '#FAF8F6',
  card: '#FFFFFF',
  border: '#ECE9E5',
  borderStrong: '#E2DFDA',
  text: '#111827',
  textSub: '#6B7280',
  textMuted: '#9CA3AF',
  red: '#D91632',
  redBright: '#E61938',
  redSoft: '#FDF0F1',
  redBorder: '#F6CFD4',
  greenBg: '#EAF7EF',
  greenText: '#147A3C',
  amberBg: '#FEF5E7',
  amberText: '#A86407',
  thumbBg: '#F8F7F6',
};

function formatMm(mm) {
  if (!Number.isFinite(mm) || mm <= 0) return '';
  return `${mm.toLocaleString('en-US')} mm`;
}

export function ProductConfigScreen({
  productId,
  user,
  onBack,
  onOpen3D,
  onOpenQuotes,
  onOpenProfile,
}) {
  const { height: windowHeight } = useWindowDimensions();
  const product = getProductById(productId);
  const [selectedIds, setSelectedIds] = useState([]);
  const [activeCategory, setActiveCategory] = useState('All Modules');
  const [busyId, setBusyId] = useState(null);
  const [touching3D, setTouching3D] = useState(false);

  // Offline model download & status state
  const [offlineStatus, setOfflineStatus] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [deletingModels, setDeletingModels] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);

  // Live 3D preview metadata (source + real bounding-box dimensions)
  const [previewMeta, setPreviewMeta] = useState({
    status: 'loading',
    sourceSummary: null,
    dimensionsMm: null,
  });

  // Action feedback & notification/actions sheet (opened from header Bell)
  const [launchingAr, setLaunchingAr] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [banner, setBanner] = useState(null); // { tone, text, actionLabel, onAction }

  const closedRef = useRef(false);
  const mountedRef = useRef(true);
  const recordedViewForRef = useRef(null);
  const downloadAbortRef = useRef(null);
  const previewRef = useRef(null);

  const cancelActiveDownload = useCallback(() => {
    if (downloadAbortRef.current) {
      downloadAbortRef.current.abort();
      downloadAbortRef.current = null;
    }
  }, []);

  const refreshDiskStatus = useCallback(async () => {
    if (!product) return;
    try {
      const status = await getSeriesOfflineStatus(product.id);
      if (mountedRef.current) setOfflineStatus(status);
    } catch {
      // Ignore transient disk check errors.
    }
  }, [product]);

  // Open configuration tracking ONCE on mount and close cleanly on exit/unmount.
  useEffect(() => {
    mountedRef.current = true;
    if (!product || !user?.user_id) {
      return () => { mountedRef.current = false; };
    }
    closedRef.current = false;
    (async () => {
      try {
        if (recordedViewForRef.current !== product.id) {
          recordedViewForRef.current = product.id;
          recordProductView(product.id).catch(() => {});
          recordRecentProduct(user.user_id, product.id).catch(() => {});
        }
        reconcilePendingPdfAnalytics(user.user_id).catch(() => {});
        await openConfiguration(product.id);
        const [saved, disk] = await Promise.all([
          getConfigurationSelection(product.id, user.user_id),
          getSeriesOfflineStatus(product.id).catch(() => null),
        ]);
        if (mountedRef.current) {
          setSelectedIds(saved);
          setOfflineStatus(disk);
        }
      } catch (error) {
        if (mountedRef.current) {
          setBanner({ tone: 'error', text: error?.message || 'Could not load configuration.' });
        }
      }
    })();

    return () => {
      mountedRef.current = false;
      cancelActiveDownload();
      previewRef.current?.abort();
      if (!closedRef.current) {
        closedRef.current = true;
        closeFeature().catch(() => {});
      }
    };
  }, [product, user?.user_id, cancelActiveDownload]);

  // Foreground-only download guard: cancel transfer if app leaves foreground.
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

  const closeAndNavigate = useCallback(async (navigateFn) => {
    cancelActiveDownload();
    previewRef.current?.abort();
    if (!closedRef.current) {
      closedRef.current = true;
      try {
        await closeFeature();
      } catch {
        // Ignore if app is not active.
      }
    }
    navigateFn?.();
  }, [cancelActiveDownload]);

  const handleBack = useCallback(() => {
    void closeAndNavigate(onBack);
  }, [closeAndNavigate, onBack]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack]);

  const categories = useMemo(() => {
    if (!product) return ['All Modules'];
    const accCats = Array.from(new Set(product.accessories.map((a) => a.category).filter(Boolean)));
    return ['Base Models', ...accCats, 'All Modules'];
  }, [product]);

  const visibleModules = useMemo(() => {
    if (!product) return [];
    if (activeCategory === 'Base Models') {
      return [
        {
          id: 'base',
          code: 'BP-15C',
          name: 'Base Printer (TU11)',
          isBase: true,
        },
      ];
    }
    const list = activeCategory === 'All Modules'
      ? product.accessories
      : product.accessories.filter((a) => a.category === activeCategory);
    return list.map((a) => ({ ...a, isBase: false }));
  }, [product, activeCategory]);

  const handlePreviewStateChange = useCallback((patch) => {
    setPreviewMeta((prev) => ({
      ...prev,
      ...patch,
      sourceSummary: patch.sourceSummary !== undefined ? patch.sourceSummary : prev.sourceSummary,
      dimensionsMm: patch.dimensionsMm !== undefined ? patch.dimensionsMm : prev.dimensionsMm,
    }));
  }, []);

  if (!product) return null;

  const selectedAccessories = product.accessories.filter((a) => selectedIds.includes(a.id));
  const totalModelFiles = offlineStatus?.totalFiles ?? product.modelFiles?.length ?? 4;
  const verifiedModelFiles = offlineStatus?.verifiedCount ?? 0;
  const isReadyOffline = Boolean(offlineStatus?.readyOffline);

  async function handleDownloadAll() {
    if (downloading || isReadyOffline) return;
    setNotifOpen(false);
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloading(true);
    setBanner(null);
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
      setPreviewReloadKey((k) => k + 1);
      if (status?.readyOffline) {
        setBanner({
          tone: 'success',
          text: `${product.id} ready offline — all ${status.totalFiles} GLB files saved.`,
        });
      }
    } catch (error) {
      if (!mountedRef.current) return;
      await refreshDiskStatus();
      if (error?.code === 'cancelled' || controller.signal.aborted) {
        setBanner({
          tone: 'warning',
          text: 'Download stopped. Any completed files were kept.',
        });
      } else {
        setBanner({
          tone: 'error',
          text: error?.message || 'Could not download the BP-15C model files.',
        });
      }
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
      if (mountedRef.current) {
        setDownloading(false);
        setDownloadProgress(null);
      }
    }
  }

  function handleDeleteModels() {
    if (downloading || deletingModels) return;
    Alert.alert(
      `Delete ${product.id} models?`,
      `This removes downloaded 3D & AR files for ${product.id} from this device.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingModels(true);
            setNotifOpen(false);
            try {
              const status = await deleteSeriesModels(product.id);
              if (mountedRef.current) {
                setOfflineStatus(status);
                setBanner({ tone: 'info', text: `Deleted local ${product.id} model files.` });
              }
            } finally {
              if (mountedRef.current) setDeletingModels(false);
            }
          },
        },
      ]
    );
  }

  async function toggleAccessory(accessory) {
    if (accessory.isBase || busyId) return;
    setBusyId(accessory.id);
    setBanner(null);
    const nextSelected = !selectedIds.includes(accessory.id);
    try {
      await setAccessorySelected(accessory.id, nextSelected, product.id);
      const refreshed = await getConfigurationSelection(product.id, user.user_id);
      if (mountedRef.current) setSelectedIds(refreshed);
    } catch (error) {
      if (mountedRef.current) {
        setBanner({ tone: 'error', text: error?.message || 'Could not save accessory selection.' });
      }
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  }

  function handleOpenFull3D() {
    if (!onOpen3D) return;
    void closeAndNavigate(() => onOpen3D(product.id, selectedIds));
  }

  async function handleOpenAr() {
    if (launchingAr) return;
    cancelActiveDownload();
    setLaunchingAr(true);
    setBanner(null);
    try {
      const res = await launchNativeAr({ product, selectedAccessoryIds: selectedIds });
      if (!mountedRef.current) return;
      if (!res.launched) {
        const needsDownload = res.code === 'download_required';
        setBanner({
          tone: 'warning',
          text: needsDownload
            ? `Please tap Download All to save the ${product.id} series before opening AR View.`
            : (res.reason || 'AR View is not available on this device.'),
          actionLabel: needsDownload && !downloading ? 'Download All' : undefined,
          onAction: needsDownload && !downloading ? handleDownloadAll : undefined,
        });
      }
    } finally {
      if (mountedRef.current) setLaunchingAr(false);
    }
  }

  async function handleGeneratePdf() {
    if (generatingPdf) return;
    setGeneratingPdf(true);
    setNotifOpen(false);
    setBanner(null);
    try {
      const result = await generateConfigurationPdf({
        product,
        selectedAccessories,
        salesperson: user,
      });
      if (!mountedRef.current) return;
      setBanner({
        tone: 'success',
        text: `PDF summary ${result.referenceCode} saved.`,
        actionLabel: 'Share PDF',
        onAction: () => {
          sharePdfFile(result.fileUri, result.referenceCode).catch(() => {});
        },
      });
    } catch (error) {
      if (mountedRef.current) {
        setBanner({ tone: 'error', text: error?.message || 'Could not generate PDF summary.' });
      }
    } finally {
      if (mountedRef.current) setGeneratingPdf(false);
    }
  }

  const progressFraction = downloadProgress && downloadProgress.totalFiles > 0
    ? Math.min(1, (downloadProgress.completedFiles + (downloadProgress.currentFileFraction ?? 0)) / downloadProgress.totalFiles)
    : 0;

  const dims = previewMeta.status === 'ready' ? previewMeta.dimensionsMm : null;
  const previewHeight = Math.max(255, Math.min(345, Math.round(windowHeight * 0.39)));

  return (
    <View style={styles.screen}>
      {/* Exact Reference 2 Header: Back + asia business solutions + Notification Bell + Profile */}
      <SalesHeader
        onBack={handleBack}
        backLabel="Back to home"
        backIcon="chevron"
        onPressNotifications={() => setNotifOpen(true)}
        hasNotificationDot={!isReadyOffline}
        onPressProfile={onOpenProfile}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        scrollEnabled={!touching3D}
        showsVerticalScrollIndicator={false}
      >
        {/* Heading Row matching Screenshot 2 + Single Compact Download Control */}
        <View style={styles.headingWrap}>
          <Text style={styles.headingTitle}>
            CONFIGURE <Text style={styles.headingTitleRed}>PRODUCT</Text>
          </Text>

          <View style={styles.modelRow}>
            <Text style={styles.modelName}>{product.modelNumber}</Text>

            <View style={styles.seriesDownloadActions}>
              {isReadyOffline ? (
                <View style={[styles.downloadPill, styles.downloadPillReady]}>
                  <Text style={styles.downloadReadyCheck}>✓</Text>
                  <Text style={styles.downloadPillTextReady}>Ready offline</Text>
                </View>
              ) : downloading ? (
                <Pressable
                  onPress={cancelActiveDownload}
                  accessibilityRole="button"
                  accessibilityLabel={`Cancel ${product.series} download`}
                  style={({ pressed }) => [styles.downloadPill, styles.downloadPillActive, pressed && styles.pressed]}
                >
                  <Text style={styles.downloadPillTextActive}>
                    {downloadProgress?.completedFiles ?? verifiedModelFiles}/{totalModelFiles} · Cancel
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={handleDownloadAll}
                  accessibilityRole="button"
                  accessibilityLabel={`Download all ${product.series} models`}
                  style={({ pressed }) => [styles.downloadPill, pressed && styles.pressed]}
                >
                  <DownloadIcon color={UI.red} size={13} />
                  <Text style={styles.downloadPillText}>
                    {verifiedModelFiles > 0 ? `Download all (${verifiedModelFiles}/${totalModelFiles})` : 'Download all'}
                  </Text>
                </Pressable>
              )}

              {!downloading && (isReadyOffline || verifiedModelFiles > 0) && (
                <Pressable
                  onPress={handleDeleteModels}
                  disabled={deletingModels}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete downloaded ${product.series} models`}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.deleteIconBtn,
                    deletingModels && styles.disabledBtn,
                    pressed && !deletingModels && styles.pressed,
                  ]}
                >
                  {deletingModels ? (
                    <ActivityIndicator size="small" color={UI.red} />
                  ) : (
                    <TrashIcon color={UI.red} size={14} />
                  )}
                </Pressable>
              )}
            </View>
          </View>
        </View>

        {/* Inline Download Progress (shown only while actively downloading) */}
        {downloading && downloadProgress && (
          <View style={styles.progressCard}>
            <View style={styles.progressTop}>
              <Text style={styles.progressLabel} numberOfLines={1}>{downloadProgress.label}</Text>
              <Text style={styles.progressPct}>{Math.round(progressFraction * 100)}%</Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.round(progressFraction * 100)}%` }]} />
            </View>
          </View>
        )}

        {/* Inline Action Feedback Banner (only when needed) */}
        {!!banner && (
          <View
            style={[
              styles.banner,
              banner.tone === 'error'
                ? styles.bannerError
                : banner.tone === 'success'
                  ? styles.bannerSuccess
                  : styles.bannerWarning,
            ]}
          >
            <Text style={styles.bannerText}>{banner.text}</Text>
            {banner.actionLabel && banner.onAction && (
              <Pressable
                onPress={banner.onAction}
                style={({ pressed }) => [styles.bannerAction, pressed && styles.pressed]}
              >
                <Text style={styles.bannerActionText}>{banner.actionLabel}</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Horizontally Scrollable Category Pill Tabs matching Reference 3 */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}
        >
          {categories.map((cat) => {
            const active = activeCategory === cat;
            return (
              <Pressable
                key={cat}
                onPress={() => setActiveCategory(cat)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.tabPill,
                  active && styles.tabPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                  {cat}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Large White Rounded Live 3D Preview Card (Main Focus — No Hotspots) */}
        <View style={[styles.previewCard, { height: previewHeight }]}>
          <Live3DPreview
            ref={previewRef}
            productId={product.id}
            selectedAccessoryIds={selectedIds}
            reloadKey={previewReloadKey}
            onStateChange={handlePreviewStateChange}
            onTouchStart={() => setTouching3D(true)}
            onTouchEnd={() => setTouching3D(false)}
            style={styles.previewCanvas}
          />

          {/* Top-left LIVE 3D RENDER pill */}
          <View style={styles.liveBadge} pointerEvents="none">
            <View style={styles.liveDot} />
            <Text style={styles.liveBadgeText}>LIVE 3D RENDER</Text>
          </View>

          {/* Top-right circular Expand button */}
          <Pressable
            onPress={handleOpenFull3D}
            accessibilityRole="button"
            accessibilityLabel="Expand 3D preview to full screen"
            style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}
          >
            <ExpandCornersIcon color="#1F2937" size={14} />
          </Pressable>

          {/* Accurate Dimension Guides (only when real GLB bounds are available) */}
          {dims && (
            <>
              <View style={styles.dimRight} pointerEvents="none">
                <View style={styles.dimTickH} />
                <View style={styles.dimVLine} />
                <View style={styles.dimHLabelWrap}>
                  <Text style={styles.dimText}>H: {formatMm(dims.height)}</Text>
                </View>
                <View style={styles.dimVLine} />
                <View style={styles.dimTickH} />
              </View>
              <View style={styles.dimBottomWrap} pointerEvents="none">
                <View style={styles.dimBottomLineRow}>
                  <View style={styles.dimTickV} />
                  <View style={styles.dimHLine} />
                  <View style={styles.dimTickV} />
                </View>
                <Text style={styles.dimText}>W: {formatMm(dims.width)}</Text>
              </View>
            </>
          )}
        </View>

        {/* Accessory Selector matching Reference 3 */}
        <View style={styles.selectorHeader}>
          <Text style={styles.selectorTitle}>SELECT EXPANSION MODULE</Text>
          <View style={styles.countPill}>
            <Text style={styles.countPillText}>{visibleModules.length} Available</Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.cardsRow}
        >
          {visibleModules.map((item) => {
            const isSelected = item.isBase || selectedIds.includes(item.id);
            const isBusy = busyId === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => toggleAccessory(item)}
                disabled={item.isBase || Boolean(busyId)}
                accessibilityRole={item.isBase ? 'text' : 'checkbox'}
                accessibilityState={{ checked: isSelected, disabled: item.isBase || Boolean(busyId) }}
                accessibilityLabel={`${item.name} (${item.code})`}
                style={({ pressed }) => [
                  styles.moduleCard,
                  isSelected && styles.moduleCardSelected,
                  pressed && !item.isBase && styles.pressed,
                ]}
              >
                <View style={[styles.thumbBox, isSelected && styles.thumbBoxSelected]}>
                  {isBusy ? (
                    <ActivityIndicator size="small" color={UI.red} />
                  ) : (
                    <Image
                      source={getProductImage(item.isBase ? 'base' : item.id)}
                      style={styles.thumbImage}
                      resizeMode="contain"
                    />
                  )}
                </View>
                <Text
                  style={[styles.moduleCode, isSelected && styles.moduleCodeSelected]}
                  numberOfLines={1}
                >
                  {item.code}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </ScrollView>

      {/* Bottom Side-by-Side 3D VIEW + AR VIEW Buttons + Copyright matching Reference 3 */}
      <View style={styles.bottomArea}>
        <View style={styles.bottomButtons}>
          <Pressable
            onPress={handleOpenFull3D}
            accessibilityRole="button"
            accessibilityLabel="Open full-screen 3D View"
            style={({ pressed }) => [styles.btn3D, pressed && styles.pressed]}
          >
            <Cube3DIcon color={UI.red} size={17} />
            <Text style={styles.btn3DText}>3D VIEW</Text>
          </Pressable>

          <Pressable
            onPress={handleOpenAr}
            disabled={launchingAr}
            accessibilityRole="button"
            accessibilityLabel="Open AR View"
            style={({ pressed }) => [
              styles.btnAR,
              launchingAr && styles.disabledBtn,
              pressed && !launchingAr && styles.pressed,
            ]}
          >
            {launchingAr ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <ArGogglesIcon color="#FFFFFF" size={18} />
                <Text style={styles.btnARText}>AR VIEW</Text>
              </>
            )}
          </Pressable>
        </View>
        <Text style={styles.copyright}>
          © 2026 asiabusinesssolutions. All Rights Reserved.
        </Text>
      </View>

      {/* Notifications / Downloads & PDF Sheet opened by the Header Bell */}
      <Modal visible={notifOpen} transparent animationType="fade" onRequestClose={() => setNotifOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setNotifOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Downloads & Configuration</Text>
            <Text style={styles.modalBody}>
              {isReadyOffline
                ? `${product.id}: All ${totalModelFiles} GLB files verified offline.`
                : `${product.id}: ${verifiedModelFiles} of ${totalModelFiles} GLB files saved locally.`}
            </Text>

            {!isReadyOffline && !downloading && (
              <Pressable onPress={handleDownloadAll} style={styles.modalPrimaryBtn}>
                <Text style={styles.modalPrimaryText}>Download All ({product.id})</Text>
              </Pressable>
            )}

            <Pressable onPress={handleGeneratePdf} disabled={generatingPdf} style={styles.modalSecondaryBtn}>
              <Text style={styles.modalSecondaryText}>
                {generatingPdf ? 'Generating PDF...' : 'Generate PDF Configuration Summary'}
              </Text>
            </Pressable>

            {onOpenQuotes && (
              <Pressable
                onPress={() => { setNotifOpen(false); void closeAndNavigate(onOpenQuotes); }}
                style={styles.modalSecondaryBtn}
              >
                <Text style={styles.modalSecondaryText}>View Saved PDF Quotes</Text>
              </Pressable>
            )}

            {(isReadyOffline || verifiedModelFiles > 0) && !downloading && (
              <Pressable onPress={handleDeleteModels} style={styles.modalDangerBtn}>
                <Text style={styles.modalDangerText}>Delete Downloaded Models</Text>
              </Pressable>
            )}

            <Pressable onPress={() => setNotifOpen(false)} style={styles.modalCloseBtn}>
              <Text style={styles.modalCloseText}>Close</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: UI.bg,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 12,
    paddingBottom: 12,
  },
  headingWrap: {
    paddingHorizontal: 18,
    marginBottom: 10,
  },
  headingTitle: {
    fontSize: 21,
    fontWeight: '900',
    color: UI.text,
    letterSpacing: 0.2,
  },
  headingTitleRed: {
    color: UI.red,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  modelName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#374151',
    letterSpacing: 0.3,
  },
  seriesDownloadActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deleteIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: UI.redSoft,
    borderWidth: 1,
    borderColor: UI.redBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: UI.redSoft,
    borderWidth: 1,
    borderColor: UI.redBorder,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  downloadPillActive: {
    backgroundColor: UI.amberBg,
    borderColor: '#F5D59C',
  },
  downloadPillReady: {
    backgroundColor: UI.greenBg,
    borderColor: '#B8E5C9',
  },
  downloadPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: UI.red,
  },
  downloadPillTextActive: {
    fontSize: 11,
    fontWeight: '700',
    color: UI.amberText,
  },
  downloadReadyCheck: {
    fontSize: 11,
    fontWeight: '900',
    color: UI.greenText,
  },
  downloadPillTextReady: {
    fontSize: 11,
    fontWeight: '700',
    color: UI.greenText,
  },
  progressCard: {
    marginHorizontal: 18,
    backgroundColor: UI.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: UI.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
    gap: 6,
  },
  progressTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  progressLabel: { flex: 1, fontSize: 12, fontWeight: '700', color: UI.text },
  progressPct: { fontSize: 11, fontWeight: '800', color: UI.red },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#ECEAE8', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: UI.red },
  banner: {
    marginHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
    borderWidth: 1,
  },
  bannerWarning: { backgroundColor: UI.amberBg, borderColor: '#F5D59C' },
  bannerError: { backgroundColor: UI.redSoft, borderColor: UI.redBorder },
  bannerSuccess: { backgroundColor: UI.greenBg, borderColor: '#B8E5C9' },
  bannerText: { flex: 1, fontSize: 12, fontWeight: '600', color: UI.text, lineHeight: 16 },
  bannerAction: { backgroundColor: UI.red, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  bannerActionText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  tabsRow: {
    paddingHorizontal: 18,
    gap: 8,
    paddingBottom: 12,
  },
  tabPill: {
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: UI.card,
    borderWidth: 1,
    borderColor: UI.border,
  },
  tabPillActive: {
    backgroundColor: UI.redBright,
    borderColor: UI.redBright,
    shadowColor: UI.red,
    shadowOpacity: 0.22,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  tabPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
  },
  tabPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  previewCard: {
    marginHorizontal: 18,
    backgroundColor: UI.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#EEECE9',
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 14,
    shadowColor: '#111827',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  previewCanvas: {
    flex: 1,
  },
  liveBadge: {
    position: 'absolute',
    top: 14,
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1,
    borderColor: '#EEECE9',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#E31837',
  },
  liveBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#374151',
    letterSpacing: 0.5,
  },
  expandBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1,
    borderColor: '#EEECE9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dimRight: {
    position: 'absolute',
    right: 12,
    top: 62,
    bottom: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dimTickH: {
    width: 8,
    height: 1,
    backgroundColor: '#CBD5E1',
  },
  dimVLine: {
    width: 1,
    flex: 1,
    backgroundColor: '#D6D3CE',
  },
  dimHLabelWrap: {
    backgroundColor: 'rgba(255,255,255,0.9)',
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 4,
    marginVertical: 2,
  },
  dimBottomWrap: {
    position: 'absolute',
    left: 42,
    right: 42,
    bottom: 8,
    alignItems: 'center',
    gap: 3,
  },
  dimBottomLineRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  dimTickV: {
    width: 1,
    height: 7,
    backgroundColor: '#CBD5E1',
  },
  dimHLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#D6D3CE',
  },
  dimText: {
    fontSize: 9.5,
    fontWeight: '600',
    color: '#6B7280',
  },
  selectorHeader: {
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  selectorTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4B5563',
    letterSpacing: 0.6,
  },
  countPill: {
    backgroundColor: UI.redSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  countPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: UI.red,
  },
  cardsRow: {
    paddingHorizontal: 18,
    gap: 10,
    paddingBottom: 4,
  },
  moduleCard: {
    width: 108,
    height: 112,
    backgroundColor: UI.card,
    borderRadius: 16,
    borderWidth: 1.2,
    borderColor: UI.border,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  moduleCardSelected: {
    borderColor: UI.red,
    borderWidth: 1.8,
  },
  thumbBox: {
    width: '100%',
    height: 68,
    borderRadius: 11,
    backgroundColor: UI.thumbBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbBoxSelected: {
    backgroundColor: UI.redSoft,
  },
  thumbImage: {
    width: 58,
    height: 58,
  },
  moduleCode: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#1F2937',
  },
  moduleCodeSelected: {
    color: UI.red,
    fontWeight: '800',
  },
  bottomArea: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: UI.bg,
  },
  bottomButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  btn3D: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: UI.card,
    borderWidth: 1.2,
    borderColor: UI.borderStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#111827',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  btn3DText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: UI.text,
    letterSpacing: 0.4,
  },
  btnAR: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: UI.redBright,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: UI.red,
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  btnARText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  copyright: {
    fontSize: 10,
    color: UI.textMuted,
    textAlign: 'center',
    marginTop: 10,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.4)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    gap: 10,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: UI.text },
  modalBody: { fontSize: 13, color: UI.textSub, lineHeight: 18, marginBottom: 4 },
  modalPrimaryBtn: {
    backgroundColor: UI.redBright,
    borderRadius: 12,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  modalSecondaryBtn: {
    backgroundColor: '#F5F4F2',
    borderRadius: 12,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSecondaryText: { color: UI.text, fontSize: 13, fontWeight: '700' },
  modalDangerBtn: {
    backgroundColor: UI.redSoft,
    borderWidth: 1,
    borderColor: UI.redBorder,
    borderRadius: 12,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDangerText: { color: UI.red, fontSize: 13, fontWeight: '700' },
  modalCloseBtn: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  modalCloseText: { color: UI.textSub, fontSize: 13, fontWeight: '700' },
  disabledBtn: { opacity: 0.6 },
  pressed: { opacity: 0.8 },
});
