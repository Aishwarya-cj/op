import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, RefreshControl, Pressable, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { adminApi } from '../../services/apiClient';
import {
  Card, Banner, EmptyState, ErrorState, LoadingState,
} from '../../components/Common';
import { FilterBar } from '../../components/legacy/FilterBar';
import { formatDuration, formatNumber, formatDateTime } from '../../utils/format';

const SORTS = [
  { key: 'engagement', label: 'Engagement' },
  { key: 'views', label: 'Views' },
  { key: 'pdf_exports', label: 'PDF exports' },
  { key: 'opens', label: 'Feature opens' },
];

export function ProductsScreen({
  token, filters, filterOptions, onFiltersChange, isOffline, onSessionExpired,
}) {
  const [sort, setSort] = useState('engagement');
  const [direction, setDirection] = useState('desc');
  const [state, setState] = useState({ data: null, meta: null, error: null, fetchedAt: null });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const requestSeq = useRef(0);
  const abortRef = useRef(null);

  const loadProducts = useCallback(async ({ isRefresh = false } = {}) => {
    const seq = ++requestSeq.current;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRefresh) setRefreshing(true);
    else if (!state.data) setLoading(true);

    try {
      const response = await adminApi.products(token, {
        period: filters.period,
        country: filters.country,
        subsidiary: filters.subsidiary,
        sort,
        direction,
        limit: 50,
      }, controller.signal);

      if (seq !== requestSeq.current) return;
      setState({
        data: response.data,
        meta: response.meta,
        error: null,
        fetchedAt: new Date().toISOString(),
      });
    } catch (error) {
      if (seq !== requestSeq.current || error.kind === 'aborted') return;
      if (error.kind === 'expired' || error.kind === 'auth') {
        onSessionExpired(error.message);
        return;
      }
      setState((prev) => ({
        ...prev,
        error: error.message || 'Could not load product analytics. Try again.',
      }));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [token, filters.period, filters.country, filters.subsidiary, sort, direction, onSessionExpired]);

  useEffect(() => {
    void loadProducts();
    return () => { abortRef.current?.abort(); };
  }, [loadProducts]);

  const items = state.data?.items ?? [];
  const tz = state.meta?.timezone;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadProducts({ isRefresh: true })}
          tintColor={COLORS.accent}
          colors={[COLORS.accent]}
        />
      }
    >
      <View style={styles.header}>
        <Text style={styles.title}>Products</Text>
        <Text style={styles.subtitle}>
          Observed product engagement from synced events (feature duration, views and PDF exports)
        </Text>
      </View>

      <FilterBar filters={filters} options={filterOptions} onChange={onFiltersChange} />

      <View style={styles.controlsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sortRow}>
          {SORTS.map((item) => {
            const active = sort === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => setSort(item.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.sortChip, active && styles.sortChipActive]}
              >
                <Text style={[styles.sortText, active && styles.sortTextActive]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <Pressable
          onPress={() => setDirection((d) => (d === 'desc' ? 'asc' : 'desc'))}
          accessibilityRole="button"
          accessibilityLabel={direction === 'desc' ? 'Order highest first' : 'Order lowest first'}
          style={styles.dirBtn}
        >
          <Text style={styles.dirBtnText}>{direction === 'desc' ? 'High ↓' : 'Low ↑'}</Text>
        </Pressable>
      </View>

      {direction === 'asc' && items.length > 0 && (
        <Text style={styles.scopeHint}>
          Showing lowest-engaged observed products only. Products with zero recorded events are not listed because no full product catalogue exists on the backend yet.
        </Text>
      )}

      {isOffline && (
        <Banner
          tone="warning"
          title="Offline"
          message={
            state.data
              ? `Showing previously loaded product analytics from ${formatDateTime(state.fetchedAt, tz)}.`
              : 'Connect to the internet to load product analytics.'
          }
          actionLabel="Retry"
          onAction={() => loadProducts({ isRefresh: true })}
        />
      )}

      {!isOffline && state.error && state.data && (
        <Banner
          tone="error"
          title="Could not refresh products"
          message={state.error}
          actionLabel="Retry"
          onAction={() => loadProducts({ isRefresh: true })}
        />
      )}

      {loading && !state.data ? (
        <Card><LoadingState label="Loading product analytics..." /></Card>
      ) : state.error && !state.data ? (
        <Card><ErrorState message={state.error} onRetry={() => loadProducts({ isRefresh: true })} /></Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            title="No activity recorded"
            message="No synced product views, feature opens or PDF exports were recorded for this period."
          />
        </Card>
      ) : (
        items.map((item) => (
          <Card key={item.product_id} style={styles.productCard}>
            <View style={styles.cardTop}>
              <View style={styles.titleWrap}>
                <Text style={styles.productName} numberOfLines={2}>{item.name || item.product_id}</Text>
                {!!item.name && <Text style={styles.productId}>{item.product_id}</Text>}
              </View>
              <View style={styles.durationPill}>
                <Text style={styles.durationLabel}>Feature time</Text>
                <Text style={styles.durationValue}>{formatDuration(item.feature_ms)}</Text>
              </View>
            </View>

            <View style={styles.primaryStats}>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Product views</Text>
                <Text style={styles.statValue}>{formatNumber(item.views)}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>PDF exports</Text>
                <Text style={styles.statValue}>{formatNumber(item.pdf_exports)}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Salespersons</Text>
                <Text style={styles.statValue}>{formatNumber(item.salespersons)}</Text>
              </View>
            </View>

            <View style={styles.opensGrid}>
              <View style={styles.openItem}>
                <Text style={styles.openLabel}>3D opens</Text>
                <Text style={styles.openValue}>{formatNumber(item.opens?.view_3d ?? 0)}</Text>
              </View>
              <View style={styles.openItem}>
                <Text style={styles.openLabel}>Config opens</Text>
                <Text style={styles.openValue}>{formatNumber(item.opens?.configuration ?? 0)}</Text>
              </View>
              <View style={styles.openItem}>
                <Text style={styles.openLabel}>Hotspots</Text>
                <Text style={styles.openValue}>{formatNumber(item.opens?.hotspot ?? 0)}</Text>
              </View>
              <View style={styles.openItem}>
                <Text style={styles.openLabel}>AR opens</Text>
                <Text style={styles.openValue}>{formatNumber(item.opens?.ar ?? 0)}</Text>
              </View>
            </View>
          </Card>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxl },
  header: { marginBottom: SPACING.md },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  subtitle: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2, lineHeight: 18 },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  sortRow: { gap: SPACING.xs },
  sortChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sortChipActive: { backgroundColor: COLORS.accentSoft, borderColor: COLORS.accentBorder },
  sortText: { fontSize: 12, fontWeight: '600', color: COLORS.textSecondary },
  sortTextActive: { color: COLORS.accentDark },
  dirBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  dirBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  scopeHint: { fontSize: 11, color: COLORS.textMuted, marginBottom: SPACING.md, lineHeight: 16 },
  productCard: { padding: SPACING.lg },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  titleWrap: { flex: 1 },
  productName: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  productId: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  durationPill: {
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'flex-end',
  },
  durationLabel: { fontSize: 10, fontWeight: '600', color: COLORS.accentDark },
  durationValue: { fontSize: 14, fontWeight: '800', color: COLORS.accentDark },
  primaryStats: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  statBox: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: RADIUS.sm,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statLabel: { fontSize: 11, color: COLORS.textMuted },
  statValue: { fontSize: 16, fontWeight: '700', color: COLORS.text, marginTop: 2 },
  opensGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: SPACING.md,
    gap: SPACING.xs,
  },
  openItem: { flex: 1, alignItems: 'center' },
  openLabel: { fontSize: 11, color: COLORS.textMuted, textAlign: 'center' },
  openValue: { fontSize: 14, fontWeight: '700', color: COLORS.text, marginTop: 2 },
});
