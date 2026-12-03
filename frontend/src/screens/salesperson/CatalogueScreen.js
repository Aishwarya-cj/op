import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, FlatList, Pressable, ScrollView, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Card, Badge, EmptyState } from '../../components/Common';
import { CATALOGUE_CATEGORIES, searchProducts } from '../../data/catalogue';

export function CatalogueScreen({ initialQuery = '', onOpenProduct }) {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState('All');

  useEffect(() => {
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [initialQuery]);

  const products = useMemo(() => searchProducts({ query, category }), [query, category]);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>Product Catalogue</Text>
        <Text style={styles.subtitle}>Browse available Sharp models and configure accessories</Text>

        <View style={styles.searchWrap}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search by model name or number"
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

        {CATALOGUE_CATEGORIES.length > 2 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
            {CATALOGUE_CATEGORIES.map((cat) => {
              const selected = category === cat;
              return (
                <Pressable
                  key={cat}
                  onPress={() => setCategory(cat)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[styles.catChip, selected && styles.catChipSelected]}
                >
                  <Text style={[styles.catText, selected && styles.catTextSelected]}>{cat}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>

      <FlatList
        data={products}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Card>
            <EmptyState
              title="No matching products"
              message="No products match your search term."
              actionLabel="Clear search"
              onAction={() => { setQuery(''); setCategory('All'); }}
            />
          </Card>
        }
        renderItem={({ item }) => (
          <Card style={styles.productCard}>
            <View style={styles.cardTop}>
              <View style={styles.visualBox}>
                <Text style={styles.visualModel}>{item.modelNumber}</Text>
                <Text style={styles.visualHint}>Image unavailable</Text>
              </View>
              <View style={styles.cardBody}>
                <Badge label={item.category} tone="neutral" />
                <Text style={styles.productName}>{item.name}</Text>
                <Text style={styles.productSeries}>{item.series}</Text>
              </View>
            </View>

            <Text style={styles.summary}>{item.summary}</Text>

            <View style={styles.specsBox}>
              {item.specifications.map((spec) => (
                <View key={spec.label} style={styles.specRow}>
                  <Text style={styles.specLabel}>{spec.label}</Text>
                  <Text style={styles.specValue}>{spec.value}</Text>
                </View>
              ))}
            </View>

            <Pressable
              onPress={() => onOpenProduct(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`View details for ${item.name}`}
              style={({ pressed }) => [styles.detailBtn, pressed && styles.pressed]}
            >
              <Text style={styles.detailBtnText}>View product details</Text>
            </Pressable>
          </Card>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  header: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg, paddingBottom: SPACING.sm },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2, marginBottom: SPACING.md },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: SPACING.md,
  },
  searchInput: { flex: 1, paddingVertical: 11, fontSize: 14, color: COLORS.text },
  clearBtn: { paddingLeft: SPACING.sm, paddingVertical: 6 },
  clearText: { fontSize: 13, fontWeight: '600', color: COLORS.accent },
  catRow: { gap: SPACING.sm, paddingTop: SPACING.sm },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  catChipSelected: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  catText: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary },
  catTextSelected: { color: '#FFFFFF' },
  listContent: { padding: SPACING.lg, paddingTop: SPACING.sm, paddingBottom: SPACING.xxl },
  productCard: { padding: SPACING.lg },
  cardTop: { flexDirection: 'row', gap: SPACING.md, alignItems: 'center', marginBottom: SPACING.md },
  visualBox: {
    width: 84,
    height: 84,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
  },
  visualModel: { fontSize: 14, fontWeight: '800', color: COLORS.accentDark },
  visualHint: { fontSize: 9, color: COLORS.textMuted, marginTop: 4, textAlign: 'center' },
  cardBody: { flex: 1, gap: 4 },
  productName: { fontSize: 18, fontWeight: '800', color: COLORS.text },
  productSeries: { fontSize: 13, color: COLORS.textSecondary, fontWeight: '500' },
  summary: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 19, marginBottom: SPACING.md },
  specsBox: {
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 6,
    marginBottom: SPACING.md,
  },
  specRow: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.sm },
  specLabel: { fontSize: 12, color: COLORS.textMuted },
  specValue: { fontSize: 12, fontWeight: '600', color: COLORS.text, flex: 1, textAlign: 'right' },
  detailBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
