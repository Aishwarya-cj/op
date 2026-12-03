import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, FlatList, Pressable, ScrollView, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { AppHeader, Card, Badge, EmptyState, MfpIllustration } from '../../components/Common';
import { CATALOGUE_CATEGORIES, searchProducts } from '../../data/catalogue';
import { getSeriesOfflineStatus } from '../../models/modelManager';

export function CatalogueScreen({ initialQuery = '', onOpenProduct }) {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState('All');
  const [offlineMap, setOfflineMap] = useState({});

  useEffect(() => {
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [initialQuery]);

  const products = useMemo(() => searchProducts({ query, category }), [query, category]);

  useEffect(() => {
    let active = true;
    Promise.all(
      products.map(async (p) => {
        const status = await getSeriesOfflineStatus(p.id).catch(() => null);
        return [p.id, status];
      })
    ).then((entries) => {
      if (active) setOfflineMap(Object.fromEntries(entries));
    });
    return () => { active = false; };
  }, [products]);

  const seriesTabs = useMemo(() => {
    const seriesList = Array.from(new Set(products.map((p) => p.series).filter(Boolean)));
    const cats = CATALOGUE_CATEGORIES.length > 2 ? CATALOGUE_CATEGORIES : ['All Models', ...seriesList.map((s) => `${s} Series`)];
    return cats;
  }, [products]);

  const [selectedTab, setSelectedTab] = useState('All Models');

  return (
    <View style={styles.screen}>
      <AppHeader brandSuffix="catalogue" />

      <View style={styles.header}>
        <Text style={styles.title}>
          SELECT YOUR <Text style={styles.titleRed}>MFP MODEL</Text>
        </Text>

        <View style={styles.searchWrap}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search by model, series, or specs..."
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search product catalogue"
            style={styles.searchInput}
          />
          {!!query && (
            <Pressable
              onPress={() => setQuery('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear product search"
              style={styles.clearBtn}
            >
              <Text style={styles.clearText}>Clear</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.countPill}>
          <View style={styles.countDot} />
          <Text style={styles.countPillText}>
            {products.length} {products.length === 1 ? 'MODEL AVAILABLE' : 'MODELS AVAILABLE'}
          </Text>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
          {seriesTabs.map((tab) => {
            const selected = selectedTab === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => {
                  setSelectedTab(tab);
                  if (CATALOGUE_CATEGORIES.includes(tab)) setCategory(tab);
                  else setCategory('All');
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[styles.catChip, selected && styles.catChipSelected]}
              >
                <Text style={[styles.catText, selected && styles.catTextSelected]}>{tab}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={products}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <Card>
            <EmptyState
              title="No matching products"
              message="No products match your search term."
              actionLabel="Clear search"
              onAction={() => { setQuery(''); setCategory('All'); setSelectedTab('All Models'); }}
            />
          </Card>
        }
        renderItem={({ item, index }) => {
          const disk = offlineMap[item.id];
          const readyOffline = Boolean(disk?.readyOffline);
          return (
            <Pressable
              onPress={() => onOpenProduct(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.name}`}
              style={({ pressed }) => [
                styles.productCard,
                index === 0 && styles.productCardFeatured,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.cardTop}>
                <View style={styles.visualBox}>
                  <MfpIllustration scale={0.95} />
                </View>
                <View style={styles.cardBody}>
                  <View style={styles.modelRow}>
                    <Text style={styles.productName}>{item.modelNumber}</Text>
                    <Badge
                      label={readyOffline ? 'Ready offline' : `${item.modelFiles?.length ?? 4} GLB models`}
                      tone={readyOffline ? 'success' : 'accent'}
                    />
                  </View>
                  <Text style={styles.productSubtitle}>{item.name} · {item.category}</Text>
                  <View style={styles.chipRow}>
                    <View style={styles.specTag}>
                      <Text style={styles.specTagText}>3D & AR Ready</Text>
                    </View>
                    <View style={styles.specTag}>
                      <Text style={styles.specTagText}>{item.accessories.length} Modules</Text>
                    </View>
                  </View>
                </View>
              </View>

              <Text style={styles.summary} numberOfLines={2}>{item.summary}</Text>

              <View style={styles.cardFooter}>
                <Text style={styles.footerSeries}>Series {item.series}</Text>
                <View style={styles.openPill}>
                  <Text style={styles.openPillText}>Open & Configure →</Text>
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  header: { paddingHorizontal: SPACING.lg, paddingTop: 4, paddingBottom: SPACING.sm },
  title: { fontSize: 20, fontWeight: '900', color: COLORS.text, letterSpacing: 0.3, marginBottom: 10 },
  titleRed: { color: COLORS.accent },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 16,
  },
  searchInput: { flex: 1, paddingVertical: 11, fontSize: 14, color: COLORS.text },
  clearBtn: { paddingLeft: SPACING.sm, paddingVertical: 6 },
  clearText: { fontSize: 12, fontWeight: '700', color: COLORS.accent },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    marginTop: 10,
  },
  countDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.accent },
  countPillText: { fontSize: 10, fontWeight: '800', color: COLORS.accent, letterSpacing: 0.5 },
  catRow: { gap: 8, paddingTop: 10 },
  catChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  catChipSelected: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  catText: { fontSize: 12, fontWeight: '700', color: COLORS.textSecondary },
  catTextSelected: { color: '#FFFFFF' },
  listContent: { padding: SPACING.lg, paddingTop: SPACING.sm, paddingBottom: SPACING.xxl },
  productCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1.2,
    borderColor: COLORS.border,
    padding: 14,
    marginBottom: SPACING.md,
    shadowColor: '#111827',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  productCardFeatured: {
    borderColor: COLORS.accent,
    borderWidth: 1.6,
  },
  cardTop: { flexDirection: 'row', gap: 12, alignItems: 'center', marginBottom: 10 },
  visualBox: {
    width: 82,
    height: 82,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { flex: 1, gap: 4 },
  modelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  productName: { fontSize: 18, fontWeight: '900', color: COLORS.text },
  productSubtitle: { fontSize: 12, color: COLORS.textSecondary, fontWeight: '600' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  specTag: {
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  specTagText: { fontSize: 10, fontWeight: '700', color: COLORS.textSecondary },
  summary: { fontSize: 12, color: COLORS.textSecondary, lineHeight: 18, marginBottom: 12 },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  footerSeries: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted },
  openPill: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
  },
  openPillText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  pressed: { opacity: 0.78 },
});
