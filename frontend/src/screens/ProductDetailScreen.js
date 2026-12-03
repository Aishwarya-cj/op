import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, ActivityIndicator, BackHandler, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import { Card, SectionHeader, Badge, Banner, EmptyState } from '../components/Common';
import { getProductById } from '../data/catalogue';
import { recordRecentProduct } from '../../localDatabase';
import { recordProductView, getConfigurationSelection } from '../../sessionTracking';
import { getNativeArStatus, launchNativeAr } from '../services/nativeArBridge';
import {
  generateConfigurationPdf, sharePdfFile, reconcilePendingPdfAnalytics,
} from '../services/pdfExportService';

export function ProductDetailScreen({
  productId, user, onBack, onConfigure, onOpenQuotes,
}) {
  const product = getProductById(productId);
  const [selectedIds, setSelectedIds] = useState([]);
  const [arStatus, setArStatus] = useState(null);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [lastExport, setLastExport] = useState(null);
  const [feedback, setFeedback] = useState(null); // { tone, title, message }

  // Record product_view ONCE per meaningful screen open for this productId.
  // Re-renders, accessory updates, and app foreground resumes do NOT add views.
  const recordedViewForRef = useRef(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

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
    const [ids, ar] = await Promise.all([
      getConfigurationSelection(product.id, user.user_id).catch(() => []),
      getNativeArStatus(product),
    ]);
    setSelectedIds(ids);
    setArStatus(ar);
  }, [product, user?.user_id]);

  useEffect(() => {
    void loadSelectionAndCapabilities();
  }, [loadSelectionAndCapabilities]);

  if (!product) {
    return (
      <View style={styles.screen}>
        <View style={styles.topBar}>
          <Pressable onPress={onBack} style={styles.backBtn}>
            <Text style={styles.backBtnText}>← Back</Text>
          </Pressable>
        </View>
        <View style={{ padding: SPACING.lg }}>
          <Card>
            <EmptyState title="Product not found" message="This product is no longer in the catalogue." actionLabel="Back" onAction={onBack} />
          </Card>
        </View>
      </View>
    );
  }

  const selectedAccessories = product.accessories.filter((a) => selectedIds.includes(a.id));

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

  async function handleLaunchAr() {
    const res = await launchNativeAr({ product, selectedAccessoryIds: selectedIds });
    if (!res.launched) {
      setFeedback({
        tone: 'warning',
        title: 'Native AR unavailable',
        message: res.reason || 'Native AR is not available on this build.',
      });
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.topBar}>
        <Pressable
          onPress={onBack}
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
          <Text style={styles.heroSub}>No product image asset bundled in this build</Text>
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
          onPress={() => onConfigure(product.id)}
          accessibilityRole="button"
          accessibilityLabel={`Configure ${product.name}`}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryBtnText}>Configure Accessories</Text>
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

      {/* 3D View & Hotspots (Honest unavailable state) */}
      <Card>
        <SectionHeader
          title="3D View & Hotspots"
          subtitle="Interactive 3D inspection and hotspot media"
        />
        <View style={styles.unavailableBox}>
          <Badge label="Unavailable in this build" tone="neutral" />
          <Text style={styles.unavailableText}>{product.capabilities.model3d.reason}</Text>
        </View>
        <Pressable
          disabled
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          style={[styles.secondaryBtn, styles.disabledBtn]}
        >
          <Text style={styles.disabledBtnText}>View in 3D (Assets required)</Text>
        </Pressable>
      </Card>

      {/* Native AR (Honest integration boundary) */}
      <Card>
        <SectionHeader
          title="Augmented Reality (AR)"
          subtitle="Native Android SceneView / ARCore placement"
        />
        {arStatus?.available ? (
          <Pressable
            onPress={handleLaunchAr}
            accessibilityRole="button"
            accessibilityLabel="Open native AR view"
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>View in Native AR</Text>
          </Pressable>
        ) : (
          <>
            <View style={styles.unavailableBox}>
              <Badge label="Blocked — Native module/assets missing" tone="warning" />
              <Text style={styles.unavailableText}>
                {arStatus?.reason || product.capabilities.nativeAr.reason}
              </Text>
            </View>
            <Pressable
              disabled
              accessibilityRole="button"
              accessibilityState={{ disabled: true }}
              style={[styles.secondaryBtn, styles.disabledBtn]}
            >
              <Text style={styles.disabledBtnText}>Open Native AR (Unavailable)</Text>
            </Pressable>
          </>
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
    height: 130,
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
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  disabledBtn: { opacity: 0.55 },
  disabledBtnText: { fontSize: 13, fontWeight: '600', color: COLORS.textMuted },
  unavailableBox: { gap: SPACING.xs, marginBottom: SPACING.xs },
  unavailableText: { fontSize: 12, color: COLORS.textSecondary, lineHeight: 17 },
  pressed: { opacity: 0.75 },
});
