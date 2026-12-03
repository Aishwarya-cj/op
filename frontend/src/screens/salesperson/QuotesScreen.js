import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, RefreshControl, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { AppHeader, Card, Badge, Banner, EmptyState } from '../../components/Common';
import { getPdfExportHistory } from '../../storage/localDatabase';
import { sharePdfFile, reconcilePendingPdfAnalytics } from '../../services/pdfExportService';
import { formatDateTime } from '../../utils/format';

export function QuotesScreen({ user, onBrowseProducts }) {
  const [items, setItems] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadQuotes = useCallback(async () => {
    if (!user?.user_id) return;
    await reconcilePendingPdfAnalytics(user.user_id).catch(() => {});
    const rows = await getPdfExportHistory(user.user_id, 50);
    setItems(rows);
  }, [user?.user_id]);

  useEffect(() => {
    void loadQuotes();
  }, [loadQuotes]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await loadQuotes();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleShare(item) {
    setErrorMsg('');
    try {
      const res = await sharePdfFile(item.file_uri, item.reference_code);
      if (!res.shared) setErrorMsg(res.reason || 'Sharing is unavailable on this device.');
    } catch (error) {
      setErrorMsg(error?.message || 'Could not open share sheet for this PDF.');
    }
  }

  return (
    <View style={styles.screen}>
      <AppHeader
        brandSuffix="catalogue"
        right={<Badge label={`${items.length} Saved`} tone="accent" />}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={COLORS.accent}
            colors={[COLORS.accent]}
          />
        }
      >
        <View style={styles.header}>
          <Text style={styles.title}>
            PDF <Text style={styles.titleRed}>SUMMARIES</Text>
          </Text>
          <Text style={styles.subtitle}>
            Configuration documents saved on this device for your account (pricing not included)
          </Text>
        </View>

        {!!errorMsg && <Banner tone="warning" title="Share notice" message={errorMsg} />}

        {items.length === 0 ? (
          <Card>
            <EmptyState
              title="No PDF summaries yet"
              message="Configure a product and generate a PDF configuration summary to see it saved here."
              actionLabel="Browse Products"
              onAction={onBrowseProducts}
            />
          </Card>
        ) : (
          items.map((item) => (
            <Card key={item.export_id}>
              <View style={styles.rowTop}>
                <View style={styles.titleWrap}>
                  <Text style={styles.productName}>{item.product_name}</Text>
                  <Text style={styles.refCode}>{item.reference_code}</Text>
                </View>
                <Badge label="PDF" tone="accent" />
              </View>

              <Text style={styles.dateText}>Generated {formatDateTime(item.created_at)}</Text>

              <View style={styles.accBox}>
                <Text style={styles.accLabel}>SELECTED MODULES</Text>
                {item.accessories.length > 0 ? (
                  item.accessories.map((acc) => (
                    <Text key={acc.id} style={styles.accItem}>
                      • {acc.name} ({acc.id})
                    </Text>
                  ))
                ) : (
                  <Text style={styles.accEmpty}>Standard base configuration (none selected)</Text>
                )}
              </View>

              <Pressable
                onPress={() => handleShare(item)}
                accessibilityRole="button"
                accessibilityLabel={`Share or open PDF ${item.reference_code}`}
                style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
              >
                <Text style={styles.shareBtnText}>Share / Save PDF</Text>
              </Pressable>
            </Card>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flex: 1 },
  content: { paddingHorizontal: SPACING.lg, paddingTop: 4, paddingBottom: SPACING.xxl },
  header: { marginBottom: SPACING.md },
  title: { fontSize: 20, fontWeight: '900', color: COLORS.text, letterSpacing: 0.3 },
  titleRed: { color: COLORS.accent },
  subtitle: { fontSize: 12, color: COLORS.textSecondary, marginTop: 3, lineHeight: 18 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: SPACING.sm },
  titleWrap: { flex: 1 },
  productName: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  refCode: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted, marginTop: 2 },
  dateText: { fontSize: 12, color: COLORS.textSecondary, marginTop: 6 },
  accBox: {
    marginTop: SPACING.md,
    padding: SPACING.md,
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 4,
  },
  accLabel: { fontSize: 10, fontWeight: '800', color: COLORS.textMuted, letterSpacing: 0.6 },
  accItem: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  accEmpty: { fontSize: 12, color: COLORS.textMuted },
  shareBtn: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1.4,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.pill,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBtnText: { fontSize: 13, fontWeight: '800', color: COLORS.text },
  pressed: { opacity: 0.75 },
});
