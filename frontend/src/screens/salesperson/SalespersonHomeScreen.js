import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, TextInput, RefreshControl, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import {
  AppHeader, Card, SectionHeader, Badge, Banner, EmptyState, MfpIllustration,
} from '../../components/Common';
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
    <View style={styles.screen}>
      <AppHeader
        brandSuffix="catalogue"
        right={
          <Badge
            label={isOffline ? 'Offline' : 'Online'}
            tone={isOffline ? 'warning' : 'success'}
          />
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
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
        <View style={styles.greetingBlock}>
          <Text style={styles.eyebrow}>WELCOME BACK</Text>
          <Text style={styles.greeting} numberOfLines={2}>
            {user?.name || 'Salesperson'}
          </Text>
          <View style={styles.orgRow}>
            <Badge label={`${user?.country || '—'} · ${user?.subsidiary || '—'}`} tone="neutral" />
            {pendingCount > 0 && (
              <Badge label={`${pendingCount} pending sync`} tone="accent" />
            )}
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

        {/* Search & Browse Card */}
        <Card>
          <Text style={styles.searchLabel}>FIND A PRODUCT</Text>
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
              <Text style={styles.searchBtnText}>Go</Text>
            </Pressable>
          </View>

          <Pressable
            onPress={() => onBrowseProducts('')}
            accessibilityRole="button"
            accessibilityLabel="Browse all products"
            style={({ pressed }) => [styles.primaryCta, pressed && styles.pressed]}
          >
            <Text style={styles.primaryCtaText}>
              BROWSE PRODUCTS ({CATALOGUE_PRODUCTS.length})  →
            </Text>
          </Pressable>
        </Card>

        {/* Recently Viewed Products */}
        <Card>
          <SectionHeader
            title="Recently viewed"
            subtitle="Quick access to models opened on this device"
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
                <View style={styles.thumbMini}>
                  <MfpIllustration scale={0.58} />
                </View>
                <View style={styles.productInfo}>
                  <Text style={styles.productName} numberOfLines={1}>{product.name}</Text>
                  <Text style={styles.productMeta} numberOfLines={1}>
                    {product.category} · {formatDateTime(product.lastViewedAt)}
                  </Text>
                </View>
                <Text style={styles.openLink}>›</Text>
              </Pressable>
            ))
          )}
        </Card>

        {/* Recent PDF Configuration Summaries */}
        <Card>
          <SectionHeader
            title="Recent PDF summaries"
            subtitle="Saved configuration documents on this device"
            actionLabel={recentQuotes.length > 0 ? 'All quotes' : undefined}
            onAction={recentQuotes.length > 0 ? onOpenQuotes : undefined}
          />
          {recentQuotes.length === 0 ? (
            <EmptyState
              title="No PDF summaries yet"
              message="Generate a PDF configuration summary from any product to see it here."
            />
          ) : (
            recentQuotes.map((quote) => (
              <Pressable
                key={quote.export_id}
                onPress={onOpenQuotes}
                style={({ pressed }) => [styles.quoteRow, pressed && styles.rowPressed]}
              >
                <View style={styles.quoteInfo}>
                  <Text style={styles.quoteTitle} numberOfLines={1}>{quote.product_name}</Text>
                  <Text style={styles.quoteMeta} numberOfLines={1}>
                    {quote.reference_code} · {formatDateTime(quote.created_at)}
                  </Text>
                </View>
                <Badge label="PDF" tone="accent" />
              </Pressable>
            ))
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
  greetingBlock: { marginBottom: SPACING.md },
  eyebrow: { fontSize: 10, fontWeight: '800', color: COLORS.accent, letterSpacing: 1 },
  greeting: { fontSize: 22, fontWeight: '900', color: COLORS.text, marginTop: 2 },
  orgRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  searchLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.textSecondary,
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
    backgroundColor: COLORS.bg,
  },
  searchBtn: {
    backgroundColor: COLORS.text,
    paddingHorizontal: 18,
    borderRadius: RADIUS.pill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  primaryCta: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.pill,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryCtaText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.5 },
  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  thumbMini: {
    width: 48,
    height: 48,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  productInfo: { flex: 1 },
  productName: { fontSize: 14, fontWeight: '800', color: COLORS.text },
  productMeta: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  openLink: { fontSize: 22, fontWeight: '600', color: COLORS.accent },
  quoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  quoteInfo: { flex: 1 },
  quoteTitle: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  quoteMeta: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  rowPressed: { opacity: 0.75 },
  pressed: { opacity: 0.78 },
});
