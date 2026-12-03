import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Image, ScrollView, Pressable, ActivityIndicator, BackHandler, AppState, StyleSheet,
} from 'react-native';
import { getProductById } from '../../data/catalogue';
import { getProductImage } from '../../data/productImages';
import {
  openConfiguration, closeFeature, getConfigurationSelection, setAccessorySelected,
} from '../../tracking/sessionTracking';
import { generateConfigurationPdf, sharePdfFile } from '../../services/pdfExportService';
import { launchNativeAr } from '../../services/nativeArBridge';
import {
  getSeriesOfflineStatus, downloadSeriesForeground,
} from '../../models/modelManager';
import { Live3DPreview } from '../../components/Live3DPreview';
import { PeopleIcon, QuoteIcon } from '../../components/Icons';

const UI = {
  bg: '#F7F6F5',
  card: '#FFFFFF',
  border: '#E9E7E4',
  borderStrong: '#DCD9D5',
  text: '#151922',
  textSub: '#6B7280',
  textMuted: '#8E95A2',
  red: '#DC1E35',
  redDark: '#B91429',
  redSoft: '#FDECEF',
  redBorder: '#F7C6CE',
  greenBg: '#EAF7EF',
  greenText: '#147A3C',
  amberBg: '#FEF5E7',
  amberText: '#A86407',
  thumbBg: '#F4F3F1',
};

// Real bundled 2D transparent PNG thumbnails for the BP-15C base printer and 3 accessories.
function ModuleThumbnail({ type }) {
  return (
    <Image
      source={getProductImage(type)}
      style={styles.thumbImage}
      resizeMode="contain"
    />
  );
}

function ExpandIcon({ color = UI.text }) {
  return (
    <View style={styles.expandBox}>
      <View style={[styles.expandCorner, styles.ecTL, { borderColor: color }]} />
      <View style={[styles.expandCorner, styles.ecTR, { borderColor: color }]} />
      <View style={[styles.expandCorner, styles.ecBL, { borderColor: color }]} />
      <View style={[styles.expandCorner, styles.ecBR, { borderColor: color }]} />
    </View>
  );
}

function Cube3DIcon({ color = UI.text }) {
  return (
    <View style={styles.cubeWrap}>
      <View style={[styles.cubeOuter, { borderColor: color }]} />
      <View style={[styles.cubeInner, { borderColor: color }]} />
    </View>
  );
}

function ArFrameIcon({ color = '#FFFFFF' }) {
  return (
    <View style={styles.arWrap}>
      <View style={[styles.expandCorner, styles.ecTL, { borderColor: color }]} />
      <View style={[styles.expandCorner, styles.ecTR, { borderColor: color }]} />
      <View style={[styles.expandCorner, styles.ecBL, { borderColor: color }]} />
      <View style={[styles.expandCorner, styles.ecBR, { borderColor: color }]} />
      <View style={[styles.arDot, { backgroundColor: color }]} />
    </View>
  );
}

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
  const product = getProductById(productId);
  const [selectedIds, setSelectedIds] = useState([]);
  const [activeCategory, setActiveCategory] = useState('All Modules');
  const [busyId, setBusyId] = useState(null);
  const [touching3D, setTouching3D] = useState(false);

  // Offline model download & status state
  const [offlineStatus, setOfflineStatus] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);

  // Live 3D preview metadata (source + real bounding-box dimensions)
  const [previewMeta, setPreviewMeta] = useState({
    status: 'loading',
    sourceSummary: null,
    dimensionsMm: null,
  });

  // Action feedback (AR missing files, PDF ready, download paused/complete)
  const [launchingAr, setLaunchingAr] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [lastExport, setLastExport] = useState(null);
  const [banner, setBanner] = useState(null); // { tone, text, actionLabel, onAction }

  const closedRef = useRef(false);
  const mountedRef = useRef(true);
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
  // Screen redraws never record extra actions.
  useEffect(() => {
    mountedRef.current = true;
    if (!product || !user?.user_id) {
      return () => { mountedRef.current = false; };
    }
    closedRef.current = false;
    (async () => {
      try {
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

  // Foreground-only download guard: cancel transfer if app leaves foreground;
  // recheck disk status when returning to foreground.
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
    return ['All Modules', 'Base Model', ...accCats];
  }, [product]);

  const visibleModules = useMemo(() => {
    if (!product) return [];
    if (activeCategory === 'Base Model') {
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
          text: 'Download stopped. Any completed files were kept on this device.',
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

  async function toggleAccessory(accessory) {
    if (accessory.isBase || busyId) return;
    setBusyId(accessory.id);
    setBanner(null);
    const nextSelected = !selectedIds.includes(accessory.id);
    try {
      // Persist selection & analytics event atomically in SQLite BEFORE updating UI.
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
    setBanner(null);
    try {
      const result = await generateConfigurationPdf({
        product,
        selectedAccessories,
        salesperson: user,
      });
      if (!mountedRef.current) return;
      setLastExport(result);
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
  const renderPillLabel = previewMeta.sourceSummary === 'local'
    ? 'OFFLINE 3D RENDER'
    : 'LIVE 3D RENDER';

  return (
    <View style={styles.screen}>
      {/* Compact Header */}
      <View style={styles.header}>
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Back to product details"
          hitSlop={8}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <Text style={styles.backChevron}>‹</Text>
        </Pressable>

        <View style={styles.brandWrap}>
          <Text style={styles.brandRed}>SHARP</Text>
          <Text style={styles.brandDark}> catalogue</Text>
        </View>

        <View style={styles.headerRight}>
          <Pressable
            onPress={handleGeneratePdf}
            disabled={generatingPdf}
            accessibilityRole="button"
            accessibilityLabel="Export PDF configuration summary"
            hitSlop={6}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            {generatingPdf ? (
              <ActivityIndicator size="small" color={UI.red} />
            ) : (
              <QuoteIcon color={UI.text} size={17} />
            )}
          </Pressable>
          {onOpenProfile && (
            <Pressable
              onPress={() => void closeAndNavigate(onOpenProfile)}
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              hitSlop={6}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <PeopleIcon color={UI.text} size={17} />
            </Pressable>
          )}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        scrollEnabled={!touching3D}
        showsVerticalScrollIndicator={false}
      >
        {/* Product Heading + Real Download Status / Download All Pill */}
        <View style={styles.headingRow}>
          <View style={styles.headingLeft}>
            <Text style={styles.headingTitle}>
              CONFIGURE <Text style={styles.headingTitleRed}>PRODUCT</Text>
            </Text>
            <Text style={styles.seriesSubtitle}>{product.name}</Text>
          </View>

          {isReadyOffline ? (
            <View style={[styles.statusPill, { backgroundColor: UI.greenBg }]}>
              <Text style={[styles.statusPillText, { color: UI.greenText }]}>Ready offline</Text>
            </View>
          ) : downloading ? (
            <Pressable
              onPress={cancelActiveDownload}
              accessibilityRole="button"
              accessibilityLabel="Cancel download"
              style={({ pressed }) => [styles.statusPill, { backgroundColor: UI.amberBg }, pressed && styles.pressed]}
            >
              <Text style={[styles.statusPillText, { color: UI.amberText }]}>Cancel</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={handleDownloadAll}
              accessibilityRole="button"
              accessibilityLabel={`Download all ${product.id} models`}
              style={({ pressed }) => [
                styles.statusPill,
                { backgroundColor: UI.redSoft, borderWidth: 1, borderColor: UI.redBorder },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.statusPillText, { color: UI.red }]}>
                {verifiedModelFiles > 0 ? `Download All (${verifiedModelFiles}/${totalModelFiles})` : 'Download All'}
              </Text>
            </Pressable>
          )}
        </View>

        {/* Inline Foreground Download Progress */}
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

        {/* Inline Feedback Banner (AR missing models, PDF saved, errors) */}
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

        {/* Horizontally Scrollable Category Pill Tabs */}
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

        {/* Large White Rounded Live 3D Preview Card */}
        <View style={styles.previewCard}>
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

          {/* Top-left LIVE 3D RENDER badge */}
          <View style={styles.liveBadge} pointerEvents="none">
            <View style={styles.liveDot} />
            <Text style={styles.liveBadgeText}>{renderPillLabel}</Text>
          </View>

          {/* Top-right Expand button -> Full-screen 3D View */}
          <Pressable
            onPress={handleOpenFull3D}
            accessibilityRole="button"
            accessibilityLabel="Expand 3D preview to full screen"
            style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}
          >
            <ExpandIcon color={UI.text} />
          </Pressable>

          {/* Accurate Dimension Guides (shown only when real GLB bounds are available) */}
          {dims && (
            <>
              <View style={styles.dimRight} pointerEvents="none">
                <View style={styles.dimVLine} />
                <View style={styles.dimLabelPill}>
                  <Text style={styles.dimText}>H: {formatMm(dims.height)}</Text>
                </View>
                <View style={styles.dimVLine} />
              </View>
              <View style={styles.dimBottom} pointerEvents="none">
                <View style={styles.dimHLine} />
                <Text style={styles.dimText}>W: {formatMm(dims.width)}</Text>
                <View style={styles.dimHLine} />
              </View>
            </>
          )}
        </View>

        {/* Accessory Selector Section */}
        <View style={styles.selectorHeader}>
          <Text style={styles.selectorTitle}>
            {activeCategory === 'Base Model' ? 'BASE MODEL' : 'SELECT EXPANSION MODULE'}
          </Text>
          <View style={styles.availPill}>
            <Text style={styles.availPillText}>
              {visibleModules.length} {activeCategory === 'Base Model' ? 'Included' : 'Available'}
            </Text>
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
                {isSelected && (
                  <View style={styles.selectedCheck}>
                    <Text style={styles.selectedCheckText}>✓</Text>
                  </View>
                )}
                <View style={[styles.thumbBox, isSelected && styles.thumbBoxSelected]}>
                  {isBusy ? (
                    <ActivityIndicator size="small" color={UI.red} />
                  ) : (
                    <ModuleThumbnail type={item.isBase ? 'base' : item.id} selected={isSelected} />
                  )}
                </View>
                <Text style={[styles.moduleCode, isSelected && styles.moduleCodeSelected]} numberOfLines={1}>
                  {item.code}
                </Text>
                <Text style={styles.moduleName} numberOfLines={1}>
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {lastExport && onOpenQuotes && (
          <Pressable
            onPress={() => void closeAndNavigate(onOpenQuotes)}
            style={({ pressed }) => [styles.quotesLink, pressed && styles.pressed]}
          >
            <Text style={styles.quotesLinkText}>
              View saved PDF ({lastExport.referenceCode}) in Quotes →
            </Text>
          </Pressable>
        )}
      </ScrollView>

      {/* Bottom Side-by-Side Action Bar (3D VIEW + AR VIEW) */}
      <View style={styles.bottomBar}>
        <Pressable
          onPress={handleOpenFull3D}
          accessibilityRole="button"
          accessibilityLabel="Open full-screen 3D View"
          style={({ pressed }) => [styles.btn3D, pressed && styles.pressed]}
        >
          <Cube3DIcon color={UI.text} />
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
              <ArFrameIcon color="#FFFFFF" />
              <Text style={styles.btnARText}>AR VIEW</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: UI.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: UI.bg,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: UI.card,
    borderWidth: 1,
    borderColor: UI.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backChevron: {
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '600',
    color: UI.text,
    marginTop: -2,
  },
  brandWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  brandRed: {
    fontSize: 14,
    fontWeight: '900',
    color: UI.red,
    letterSpacing: 0.6,
  },
  brandDark: {
    fontSize: 13,
    fontWeight: '600',
    color: UI.text,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 16,
  },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 12,
  },
  headingLeft: {
    flex: 1,
  },
  headingTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: UI.text,
    letterSpacing: 0.3,
  },
  headingTitleRed: {
    color: UI.red,
  },
  seriesSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: UI.textSub,
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    marginTop: 2,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  progressCard: {
    backgroundColor: UI.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: UI.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    gap: 6,
  },
  progressTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  progressLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: UI.text,
  },
  progressPct: {
    fontSize: 11,
    fontWeight: '800',
    color: UI.red,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#ECEAE8',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: UI.red,
  },
  banner: {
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
  bannerWarning: {
    backgroundColor: UI.amberBg,
    borderColor: '#F5D59C',
  },
  bannerError: {
    backgroundColor: UI.redSoft,
    borderColor: UI.redBorder,
  },
  bannerSuccess: {
    backgroundColor: UI.greenBg,
    borderColor: '#B8E5C9',
  },
  bannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: UI.text,
    lineHeight: 16,
  },
  bannerAction: {
    backgroundColor: UI.red,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  bannerActionText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  tabsRow: {
    gap: 8,
    paddingBottom: 12,
  },
  tabPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: UI.card,
    borderWidth: 1,
    borderColor: UI.border,
  },
  tabPillActive: {
    backgroundColor: UI.red,
    borderColor: UI.red,
  },
  tabPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: UI.textSub,
  },
  tabPillTextActive: {
    color: '#FFFFFF',
  },
  previewCard: {
    height: 318,
    backgroundColor: UI.card,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: UI.border,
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
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: UI.border,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: UI.red,
  },
  liveBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: UI.text,
    letterSpacing: 0.5,
  },
  expandBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: UI.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandBox: {
    width: 14,
    height: 14,
    position: 'relative',
  },
  expandCorner: {
    position: 'absolute',
    width: 5,
    height: 5,
  },
  ecTL: { top: 0, left: 0, borderTopWidth: 1.8, borderLeftWidth: 1.8 },
  ecTR: { top: 0, right: 0, borderTopWidth: 1.8, borderRightWidth: 1.8 },
  ecBL: { bottom: 0, left: 0, borderBottomWidth: 1.8, borderLeftWidth: 1.8 },
  ecBR: { bottom: 0, right: 0, borderBottomWidth: 1.8, borderRightWidth: 1.8 },
  dimRight: {
    position: 'absolute',
    right: 10,
    top: 56,
    bottom: 34,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dimVLine: {
    width: 1,
    flex: 1,
    backgroundColor: '#D6D3CE',
  },
  dimLabelPill: {
    backgroundColor: 'rgba(255,255,255,0.88)',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  dimBottom: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dimHLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#D6D3CE',
  },
  dimText: {
    fontSize: 10,
    fontWeight: '700',
    color: UI.textMuted,
  },
  selectorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  selectorTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: UI.text,
    letterSpacing: 0.7,
  },
  availPill: {
    backgroundColor: UI.redSoft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  availPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: UI.red,
  },
  cardsRow: {
    gap: 10,
    paddingBottom: 4,
  },
  moduleCard: {
    width: 114,
    backgroundColor: UI.card,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: UI.border,
    padding: 8,
    alignItems: 'center',
    position: 'relative',
  },
  moduleCardSelected: {
    borderColor: UI.red,
    borderWidth: 1.8,
    backgroundColor: '#FFFBFB',
  },
  selectedCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: UI.red,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  selectedCheckText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
  },
  thumbBox: {
    width: '100%',
    height: 58,
    borderRadius: 10,
    backgroundColor: UI.thumbBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 7,
  },
  thumbBoxSelected: {
    backgroundColor: UI.redSoft,
  },
  thumbImage: {
    width: 52,
    height: 52,
  },
  thumbGraphic: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbGraphicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  gTopLid: {
    width: 32,
    height: 7,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    marginBottom: 2,
  },
  gBody: {
    width: 34,
    height: 28,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingVertical: 4,
  },
  gPanel: {
    width: 12,
    height: 4,
    borderRadius: 2,
    alignSelf: 'flex-end',
    marginRight: 4,
  },
  gSlot: {
    width: 22,
    height: 3,
    borderRadius: 1.5,
  },
  gBaseFeet: {
    width: 30,
    height: 3,
    borderRadius: 1.5,
    marginTop: 2,
  },
  gDrawer: {
    width: 38,
    height: 15,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gHandle: {
    width: 14,
    height: 3.5,
    borderRadius: 2,
  },
  gTraysCol: {
    alignItems: 'flex-end',
  },
  gTrayBar: {
    width: 15,
    height: 4,
    borderRadius: 2,
    transform: [{ rotate: '12deg' }],
  },
  gFinisherTower: {
    width: 22,
    height: 36,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gLctBox: {
    width: 34,
    height: 30,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gLctLine: {
    width: 24,
    height: 2,
    borderRadius: 1,
  },
  moduleCode: {
    fontSize: 11,
    fontWeight: '800',
    color: UI.text,
  },
  moduleCodeSelected: {
    color: UI.red,
  },
  moduleName: {
    fontSize: 10,
    fontWeight: '500',
    color: UI.textSub,
    marginTop: 1,
  },
  quotesLink: {
    marginTop: 10,
    alignSelf: 'center',
    paddingVertical: 6,
  },
  quotesLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: UI.red,
  },
  bottomBar: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: UI.bg,
    borderTopWidth: 1,
    borderTopColor: UI.border,
  },
  btn3D: {
    flex: 1,
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: UI.card,
    borderWidth: 1.5,
    borderColor: UI.borderStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btn3DText: {
    fontSize: 13,
    fontWeight: '800',
    color: UI.text,
    letterSpacing: 0.4,
  },
  btnAR: {
    flex: 1,
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: UI.red,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btnARText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  cubeWrap: {
    width: 15,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cubeOuter: {
    width: 12,
    height: 12,
    borderWidth: 1.7,
    borderRadius: 2.5,
  },
  cubeInner: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderWidth: 1.4,
    borderRadius: 1,
  },
  arWrap: {
    width: 15,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.25,
  },
  disabledBtn: { opacity: 0.6 },
  pressed: { opacity: 0.78 },
});
