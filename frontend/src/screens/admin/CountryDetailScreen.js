import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, RefreshControl, Pressable, BackHandler, StyleSheet,
} from 'react-native';
import { adminApi } from '../../services/apiClient';
import { Banner, EmptyState, ErrorState, LoadingState } from '../../components/Common';
import {
  DASH, PeriodPills, SummaryKpiGrid, FeatureUsageCard, SalespersonRow,
} from '../../components/DashboardWidgets';

export function CountryDetailScreen({
  token,
  countryName,
  filters,
  onFiltersChange,
  isOffline,
  onSessionExpired,
  onBack,
  onSelectSalesperson,
}) {
  const [state, setState] = useState({ data: null, error: null, notFound: false });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const requestSeq = useRef(0);
  const abortRef = useRef(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const loadCountryDetail = useCallback(async ({ isRefresh = false } = {}) => {
    const seq = ++requestSeq.current;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRefresh) setRefreshing(true);
    else if (!state.data) setLoading(true);

    try {
      const response = await adminApi.countryDetail(token, countryName, {
        period: filters.period,
      }, controller.signal);

      if (seq !== requestSeq.current) return;
      setState({ data: response.data, error: null, notFound: false });
    } catch (error) {
      if (seq !== requestSeq.current || error.kind === 'aborted') return;
      if (error.kind === 'expired' || error.kind === 'auth') {
        onSessionExpired(error.message);
        return;
      }
      setState((prev) => ({
        ...prev,
        error: error.message || 'Could not load country analytics.',
        notFound: error.kind === 'not_found',
      }));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [token, countryName, filters.period, onSessionExpired]);

  useEffect(() => {
    void loadCountryDetail();
    return () => { abortRef.current?.abort(); };
  }, [loadCountryDetail]);

  const data = state.data;
  const summary = data?.summary;
  const salespersons = data?.salespersons ?? [];
  const avgUsagePerUser = summary
    ? (summary.average_usage_per_user_ms
      ?? (summary.total_salespersons > 0 ? Math.round(summary.foreground_ms / summary.total_salespersons) : 0))
    : 0;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadCountryDetail({ isRefresh: true })}
          tintColor={DASH.blue}
          colors={[DASH.blue]}
        />
      }
    >
      <View style={styles.inner}>
        {/* Back Header */}
        <Pressable
          onPress={onBack}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Back from ${countryName}`}
          style={({ pressed }) => [styles.backHeader, pressed && styles.pressed]}
        >
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.backTitle}>{countryName}</Text>
        </Pressable>

        {/* Date Filter Pills */}
        <PeriodPills
          value={filters.period}
          onChange={(period) => onFiltersChange({ ...filters, period })}
        />

        {isOffline && (
          <Banner
            tone="warning"
            title="Offline"
            message="Showing previously loaded country details."
            actionLabel="Retry"
            onAction={() => loadCountryDetail({ isRefresh: true })}
          />
        )}

        {loading && !data ? (
          <View style={styles.card}>
            <LoadingState label="Loading country analytics..." />
          </View>
        ) : state.notFound ? (
          <View style={styles.card}>
            <EmptyState
              title="Country not found"
              message="No salespersons are assigned to this country."
              actionLabel="Back"
              onAction={onBack}
            />
          </View>
        ) : state.error && !data ? (
          <View style={styles.card}>
            <ErrorState message={state.error} onRetry={() => loadCountryDetail({ isRefresh: true })} />
          </View>
        ) : data && summary && (
          <>
            {/* 2x2 Summary KPI Grid */}
            <SummaryKpiGrid
              totalUsers={summary.total_salespersons}
              avgUsageMs={avgUsagePerUser}
              activeUsers={summary.active_salespersons}
              inactiveUsers={summary.inactive_salespersons}
            />

            {/* Feature Usage */}
            <FeatureUsageCard
              title="Feature usage"
              features={data.features ?? []}
              pdfExports={summary.pdf_exports ?? 0}
              detailedFormat={false}
            />

            {/* Salespersons in this Country */}
            <View style={styles.listCard}>
              {salespersons.length === 0 ? (
                <EmptyState
                  title="No salespersons"
                  message="No salespersons found in this country."
                />
              ) : (
                salespersons.map((person, index) => (
                  <SalespersonRow
                    key={person.user_id}
                    person={person}
                    isLast={index === salespersons.length - 1}
                    onPress={() => onSelectSalesperson(person.user_id)}
                  />
                ))
              )}
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: DASH.pageBg,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 28,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: 480,
  },
  backHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    marginBottom: 14,
    paddingVertical: 2,
  },
  backArrow: {
    fontSize: 18,
    color: DASH.text,
  },
  backTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: DASH.text,
  },
  card: {
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 14,
    padding: 16,
  },
  listCard: {
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 14,
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.72,
  },
});
