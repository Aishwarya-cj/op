import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, BackHandler, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Card, SectionHeader, Banner } from '../../components/Common';
import { getProductById } from '../../data/catalogue';
import {
  openConfiguration, closeFeature, getConfigurationSelection, setAccessorySelected,
} from '../../tracking/sessionTracking';
import { generateConfigurationPdf, sharePdfFile } from '../../services/pdfExportService';
import { launchNativeAr } from '../../services/nativeArBridge';

export function ProductConfigScreen({ productId, user, onBack, onOpen3D, onOpenQuotes }) {
  const product = getProductById(productId);
  const [selectedIds, setSelectedIds] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [launchingAr, setLaunchingAr] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [lastExport, setLastExport] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const closedRef = useRef(false);

  // Open configuration tracking on mount and close cleanly on exit/unmount.
  useEffect(() => {
    if (!product || !user?.user_id) return undefined;
    closedRef.current = false;
    let mounted = true;
    (async () => {
      try {
        await openConfiguration(product.id);
        const saved = await getConfigurationSelection(product.id, user.user_id);
        if (mounted) setSelectedIds(saved);
      } catch (error) {
        if (mounted) setErrorMsg(error?.message || 'Could not load configuration.');
      }
    })();

    return () => {
      mounted = false;
      if (!closedRef.current) {
        closedRef.current = true;
        closeFeature().catch(() => {});
      }
    };
  }, [product, user?.user_id]);

  const handleBack = useCallback(async () => {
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

  if (!product) return null;

  async function toggleAccessory(accessory) {
    if (busyId) return;
    setBusyId(accessory.id);
    setErrorMsg('');
    setInfoMsg('');
    const nextSelected = !selectedIds.includes(accessory.id);
    try {
      // Persist selection & event atomically in SQLite BEFORE updating UI state,
      // so UI and recorded events stay consistent if the database write fails.
      await setAccessorySelected(accessory.id, nextSelected, product.id);
      const refreshed = await getConfigurationSelection(product.id, user.user_id);
      setSelectedIds(refreshed);
    } catch (error) {
      setErrorMsg(error?.message || 'Could not save accessory selection.');
    } finally {
      setBusyId(null);
    }
  }

  const selectedAccessories = product.accessories.filter((a) => selectedIds.includes(a.id));

  async function handleGeneratePdf() {
    if (generatingPdf) return;
    setGeneratingPdf(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      const result = await generateConfigurationPdf({
        product,
        selectedAccessories,
        salesperson: user,
      });
      setLastExport(result);
      setInfoMsg(`PDF Configuration Summary ${result.referenceCode} generated and saved.`);
    } catch (error) {
      setErrorMsg(error?.message || 'Could not generate PDF summary.');
    } finally {
      setGeneratingPdf(false);
    }
  }

  async function handleSharePdf() {
    if (!lastExport?.fileUri) return;
    try {
      await sharePdfFile(lastExport.fileUri, lastExport.referenceCode);
    } catch (error) {
      setErrorMsg(error?.message || 'Could not open share sheet.');
    }
  }

  async function handleOpen3D() {
    if (!onOpen3D) return;
    if (!closedRef.current) {
      closedRef.current = true;
      try {
        await closeFeature();
      } catch {
        // Ignore if app is not active.
      }
    }
    onOpen3D(product.id, selectedIds);
  }

  async function handleOpenAr() {
    if (launchingAr) return;
    setLaunchingAr(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      const res = await launchNativeAr({ product, selectedAccessoryIds: selectedIds });
      if (!res.launched) {
        setErrorMsg(res.reason || 'Please download the BP-15C series before opening AR.');
      }
    } finally {
      setLaunchingAr(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.topBar}>
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="Back to product details"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <Text style={styles.backBtnText}>← Done</Text>
        </Pressable>
        <Text style={styles.headerModel}>{product.modelNumber}</Text>
      </View>

      <Text style={styles.title}>Configure {product.name}</Text>
      <Text style={styles.subtitle}>
        Select optional accessories using checkboxes. Quantity is fixed to 1 per accessory.
      </Text>

      {!!errorMsg && <Banner tone="error" title="Configuration error" message={errorMsg} />}
      {!!infoMsg && (
        <Banner
          tone="info"
          title="PDF ready"
          message={infoMsg}
          actionLabel="View Quotes"
          onAction={onOpenQuotes}
        />
      )}

      <Card style={styles.listCard}>
        {product.accessories.map((accessory, index) => {
          const checked = selectedIds.includes(accessory.id);
          const isBusy = busyId === accessory.id;
          return (
            <Pressable
              key={accessory.id}
              onPress={() => toggleAccessory(accessory)}
              disabled={Boolean(busyId)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked, disabled: Boolean(busyId) }}
              accessibilityLabel={`${accessory.name} (${accessory.code})`}
              style={({ pressed }) => [
                styles.accRow,
                index === product.accessories.length - 1 && styles.accRowLast,
                checked && styles.accRowChecked,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                {checked && <View style={styles.checkboxMark} />}
              </View>
              <View style={styles.accBody}>
                <View style={styles.accTitleRow}>
                  <Text style={styles.accName}>{accessory.name}</Text>
                  <Text style={styles.accCode}>{accessory.code}</Text>
                </View>
                <Text style={styles.accDesc}>{accessory.description}</Text>
              </View>
              {isBusy && <ActivityIndicator size="small" color={COLORS.accent} />}
            </Pressable>
          );
        })}
      </Card>

      <Card>
        <SectionHeader
          title="Configuration summary"
          subtitle={`${selectedAccessories.length} of ${product.accessories.length} optional accessories selected`}
        />
        <View style={styles.previewRow}>
          {onOpen3D && (
            <Pressable
              onPress={handleOpen3D}
              accessibilityRole="button"
              accessibilityLabel="Open configured printer in 3D view"
              style={({ pressed }) => [styles.previewBtn, pressed && styles.pressed]}
            >
              <Text style={styles.previewBtnText}>Open 3D View</Text>
            </Pressable>
          )}
          <Pressable
            onPress={handleOpenAr}
            disabled={launchingAr}
            accessibilityRole="button"
            accessibilityLabel="Open configured printer in AR"
            style={({ pressed }) => [
              styles.previewSecondaryBtn,
              launchingAr && styles.disabledBtn,
              pressed && !launchingAr && styles.pressed,
            ]}
          >
            {launchingAr ? (
              <ActivityIndicator color={COLORS.text} size="small" />
            ) : (
              <Text style={styles.secondaryBtnText}>Open AR</Text>
            )}
          </Pressable>
        </View>
        <Pressable
          onPress={handleGeneratePdf}
          disabled={generatingPdf}
          accessibilityRole="button"
          accessibilityLabel="Generate PDF configuration summary"
          style={({ pressed }) => [
            styles.primaryBtn,
            generatingPdf && styles.disabledBtn,
            pressed && !generatingPdf && styles.pressed,
          ]}
        >
          {generatingPdf ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.primaryBtnText}>Generate Configuration Summary PDF</Text>
          )}
        </Pressable>

        {lastExport && (
          <Pressable
            onPress={handleSharePdf}
            accessibilityRole="button"
            accessibilityLabel="Share generated PDF"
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
  headerModel: { fontSize: 13, fontWeight: '700', color: COLORS.accentDark },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.textSecondary, marginTop: 4, marginBottom: SPACING.md, lineHeight: 19 },
  listCard: { padding: 0, overflow: 'hidden' },
  accRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.lg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.md,
  },
  accRowLast: { borderBottomWidth: 0 },
  accRowChecked: { backgroundColor: COLORS.accentSoft },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { borderColor: COLORS.accent, backgroundColor: COLORS.accent },
  checkboxMark: {
    width: 10,
    height: 6,
    borderLeftWidth: 2.2,
    borderBottomWidth: 2.2,
    borderColor: '#FFFFFF',
    transform: [{ rotate: '-45deg' }],
    marginBottom: 2,
  },
  accBody: { flex: 1 },
  accTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  accName: { fontSize: 15, fontWeight: '700', color: COLORS.text, flex: 1 },
  accCode: { fontSize: 12, fontWeight: '600', color: COLORS.textMuted },
  accDesc: { fontSize: 12, color: COLORS.textSecondary, marginTop: 3, lineHeight: 17 },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  secondaryBtn: {
    marginTop: SPACING.sm,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  previewRow: { flexDirection: 'row', gap: SPACING.sm, marginBottom: SPACING.sm },
  previewBtn: {
    flex: 1,
    backgroundColor: COLORS.text,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  previewSecondaryBtn: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: { opacity: 0.6 },
  rowPressed: { opacity: 0.8 },
  pressed: { opacity: 0.75 },
});
