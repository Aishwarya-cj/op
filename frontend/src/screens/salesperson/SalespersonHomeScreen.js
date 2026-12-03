import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, TextInput, RefreshControl, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Card, SectionHeader, Badge, Banner, EmptyState } from '../../components/Common';
import { CATALOGUE_PRODUCTS, getProductById } from '../../data/catalogue';
import { getRecentProducts, getPdfExportHistory } from '../../storage/localDatabase';
import { formatDateTime } from '../../utils/format';

export function SalespersonHomeScreen({
  user, isOffline, isOfflineSession, autoSyncState, onBrowseProducts, onOpenProduct, onOpenQuotes,
}) {
  const [searchText, setSearchText] = useState('');
  const [recentProducts, setRecentProducts] = useState([]);
  const [recentQuotes, setRecentQuotes] = useState([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadLocal = useCallback(async () => {
    if (!user?.user_id) return;
    const [recentRows, quotes] = await Promise.all([
      getRecentProducts(user.user_id, 5).catch(() => []),
      getPdfExportHistory(user.user_id, 3).catch(() => []),
    ]);
    // Deduplicate by canonical product.id so legacy IDs (e.g. BP-51C -> BP-15C)
    // collapse into a single "Recently viewed" entry keeping the most recent view.
    const seenIds = new Set();
    const mapped = [];
    for (const row of recentRows) {
      const product = getProductById(row.product_id);
      if (!product || seenIds.has(product.id)) continue;
      seenIds.add(product.id);
      mapped.push({ ...product, lastViewedAt: row.last_viewed_at });
    }
    setRecentProducts(mapped);
    setRecentQuotes(quotes);
  }, [user?.user_id]);

  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await loadLocal();
    } finally {
      setRefreshing(false);
    }
  }

  function handleSearchSubmit() {
    onBrowseProducts(searchText.trim());
  }

  const pendingCount = (autoSyncState?.counts?.pendingSessions ?? 0) + (autoSyncState?.counts?.pendingActivities ?? 0);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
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
        <Text style={styles.eyebrow}>SHARP DIGITAL CATALOGUE</Text>
        <Text style={styles.greeting} numberOfLines={2}>
          Hello, {user?.name || 'Salesperson'}
        </Text>
        <View style={styles.orgRow}>
          <Badge label={`${user?.country || '—'} · ${user?.subsidiary || '—'}`} tone="neutral" />
          {isOffline && <Badge label="Offline" tone="warning" />}
        </View>
      </View>

      {isOfflineSession && (
        <Banner
          tone="warning"
          title="Offline session"
          message="You can browse products, configure accessories and generate PDF summaries offline. Activity saves locally and will sync when you are back online."
        />
      )}

      {autoSyncState?.result === 'reauth_required' && !isOffline && (
        <Banner
          tone="warning"
          title="Sign in required to sync"
          message="Your online session expired. Sign out and sign in again to upload pending offline usage."
        />
      )}

      <Card>
        <Text style={styles.searchLabel}>Find a product</Text>
        <View style={styles.searchRow}>
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder="Search by model name or number"
            placeholderTextColor={COLORS.textMuted}
            returnKeyType="search"
            onSubmitEditing={handleSearchSubmit}
            accessibilityLabel="Search products"
            style={styles.searchInput}
          />
          <Pressable
            onPress={handleSearchSubmit}
            accessibilityRole="button"
            accessibilityLabel="Search catalogue"
            style={({ pressed }) => [styles.searchBtn, pressed && styles.pressed]}
          >
            <Text style={styles.searchBtnText}>Search</Text>
          </Pressable>
        </View>

        <Pressable
          onPress={() => onBrowseProducts('')}
          accessibilityRole="button"
          accessibilityLabel="Browse all products"
          style={({ pressed }) => [styles.primaryCta, pressed && styles.pressed]}
        >
          <Text style={styles.primaryCtaText}>Browse Products ({CATALOGUE_PRODUCTS.length})</Text>
        </Pressable>
      </Card>

      <Card>
        <SectionHeader
          title="Recently viewed"
          subtitle="Products you opened on this device"
          actionLabel="Catalogue"
          onAction={() => onBrowseProducts('')}
        />
        {recentProducts.length === 0 ? (
          <EmptyState
            title="No recently viewed products"
            message="Open a product from the catalogue to see it here for quick access."
            actionLabel="Browse Products"
            onAction={() => onBrowseProducts('')}
          />
        ) : (
          recentProducts.map((product) => (
            <Pressable
              key={product.id}
              onPress={() => onOpenProduct(product.id)}
              accessibilityRole="button"
              accessibilityLabel={`Open ${product.name}`}
              style={({ pressed }) => [styles.productRow, pressed && styles.rowPressed]}
            >
              <View style={styles.productInfo}>
                <Text style={styles.productName} numberOfLines={1}>{product.name}</Text>
                <Text style={styles.productMeta} numberOfLines={1}>
                  {product.category} · Viewed {formatDateTime(product.lastViewedAt)}
                </Text>
              </View>
              <Text style={styles.openLink}>Open →</Text>
            </Pressable>
          ))
        )}
      </Card>

      <Card>
        <SectionHeader
          title="Featured product"
          subtitle="Available in this catalogue"
        />
        {CATALOGUE_PRODUCTS.map((product) => (
          <Pressable
            key={product.id}
            onPress={() => onOpenProduct(product.id)}
            accessibilityRole="button"
            accessibilityLabel={`View details for ${product.name}`}
            style={({ pressed }) => [styles.featuredRow, pressed && styles.rowPressed]}
          >
            <View style={styles.modelThumb}>
              <Text style={styles.modelThumbText}>{product.modelNumber}</Text>
            </View>
            <View style={styles.productInfo}>
              <Text style={styles.productName}>{product.name}</Text>
              <Text style={styles.productMeta}>{product.series} · {product.category}</Text>
              <Text style={styles.featuredDesc} numberOfLines={2}>{product.summary}</Text>
            </View>
          </Pressable>
        ))}
      </Card>

      {recentQuotes.length > 0 && (
        <Card>
          <SectionHeader
            title="Recent PDF summaries"
            subtitle="Saved configuration summaries"
            actionLabel="View all"
            onAction={onOpenQuotes}
          />
          {recentQuotes.map((quote) => (
            <Pressable
              key={quote.export_id}
              onPress={onOpenQuotes}
              style={({ pressed }) => [styles.productRow, pressed && styles.rowPressed]}
            >
              <View style={styles.productInfo}>
                <Text style={styles.productName}>{quote.product_name}</Text>
                <Text style={styles.productMeta}>
                  {quote.reference_code} · {formatDateTime(quote.created_at)}
                </Text>
              </View>
              <Text style={styles.openLink}>Open →</Text>
            </Pressable>
          ))}
        </Card>
      )}

      <View style={styles.syncFooter}>
        <Text style={styles.syncFooterText}>
          {isOffline
            ? 'Offline mode · Activity saved locally'
            : pendingCount > 0
              ? `Online · ${pendingCount} local usage ${pendingCount === 1 ? 'record' : 'records'} queued for scheduled sync`
              : 'Online · Local usage up to date'}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxl },
  header: { marginBottom: SPACING.md },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.5, color: COLORS.accent },
  greeting: { fontSize: 24, fontWeight: '800', color: COLORS.text, marginTop: 4 },
  orgRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.sm },
  searchLabel: { fontSize: 13, fontWeight: '700', color: COLORS.text, marginBottom: SPACING.sm },
  searchRow: { flexDirection: 'row', gap: SPACING.sm },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
    backgroundColor: COLORS.surfaceAlt,
  },
  searchBtn: {
    backgroundColor: COLORS.text,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 16,
    justifyContent: 'center',
    minHeight: 42,
  },
  searchBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  primaryCta: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryCtaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  featuredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingVertical: 6,
  },
  modelThumb: {
    width: 68,
    height: 68,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 4,
  },
  modelThumbText: { fontSize: 12, fontWeight: '800', color: COLORS.accentDark, textAlign: 'center' },
  productInfo: { flex: 1 },
  productName: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  productMeta: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  featuredDesc: { fontSize: 12, color: COLORS.textSecondary, marginTop: 4, lineHeight: 17 },
  openLink: { fontSize: 13, fontWeight: '700', color: COLORS.accent },
  rowPressed: { opacity: 0.7 },
  syncFooter: { alignItems: 'center', paddingVertical: SPACING.sm },
  syncFooterText: { fontSize: 12, color: COLORS.textMuted, textAlign: 'center' },
  pressed: { opacity: 0.75 },
});
