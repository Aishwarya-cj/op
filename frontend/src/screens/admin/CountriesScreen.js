import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, RefreshControl, Pressable, StyleSheet,
} from 'react-native';
import { adminApi } from '../../services/apiClient';
import { AppHeader, Banner, EmptyState, ErrorState, LoadingState } from '../../components/Common';
import { GlobeIcon } from '../../components/Icons';
import { DASH, PeriodPills } from '../../components/DashboardWidgets';
import { formatBarDuration, formatNumber, formatPercent } from '../../utils/format';

export function CountriesScreen({
  token,
  filters,
  onFiltersChange,
  isOffline,
  onSessionExpired,
  onSelectCountry,
}) {
  const [state, setState] = useState({ data: null, error: null });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const requestSeq = useRef(0);
  const abortRef = useRef(null);

  const loadCountries = useCallback(async ({ isRefresh = false } = {}) => {
    const seq = ++requestSeq.current;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRefresh) setRefreshing(true);
    else if (!state.data) setLoading(true);

    try {
      const response = await adminApi.breakdown(token, {
        period: filters.period,
      }, controller.signal);

      if (seq !== requestSeq.current) return;
      setState({ data: response.data, error: null });
    } catch (error) {
      if (seq !== requestSeq.current || error.kind === 'aborted') return;
      if (error.kind === 'expired' || error.kind === 'auth') {
        onSessionExpired(error.message);
        return;
      }
      setState((prev) => ({
        ...prev,
        error: error.message || 'Could not load countries.',
      }));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [token, filters.period, onSessionExpired]);

  useEffect(() => {
    void loadCountries();
    return () => { abortRef.current?.abort(); };
  }, [loadCountries]);

  const countries = state.data?.countries ?? [];
  const maxMs = Math.max(0, ...countries.map((c) => c.foreground_ms ?? 0));

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadCountries({ isRefresh: true })}
          tintColor={DASH.blue}
          colors={[DASH.blue]}
        />
      }
    >
      <View style={styles.inner}>
        <AppHeader brandSuffix="analytics" style={styles.topHeader} />
        <View style={styles.header}>
          <Text style={styles.headerTitle}>
            ACTIVE <Text style={styles.headerTitleRed}>COUNTRIES</Text>
          </Text>
        </View>

        {/* Date Filter Pills */}
        <PeriodPills
          value={filters.period}
          onChange={(period) => onFiltersChange({ ...filters, period })}
        />

        {isOffline && (
          <Banner
            tone="warning"
            title="Offline"
            message="Showing previously loaded country rankings."
            actionLabel="Retry"
            onAction={() => loadCountries({ isRefresh: true })}
          />
        )}

        {loading && !state.data ? (
          <View style={styles.listCard}>
            <LoadingState label="Loading countries..." />
          </View>
        ) : state.error && !state.data ? (
          <View style={styles.listCard}>
            <ErrorState message={state.error} onRetry={() => loadCountries({ isRefresh: true })} />
          </View>
        ) : countries.length === 0 ? (
          <View style={styles.listCard}>
            <EmptyState title="No countries found" message="No registered salespersons found." />
          </View>
        ) : (
          <View style={styles.listCard}>
            {countries.map((item, index) => {
              const ms = item.foreground_ms ?? 0;
              const ratio = maxMs > 0 ? ms / maxMs : 0;
              const widthPct = ms > 0 ? Math.max(8, Math.round(ratio * 100)) : 0;
              const isLast = index === countries.length - 1;
              return (
                <Pressable
                  key={item.country}
                  onPress={() => onSelectCountry(item.country)}
                  accessibilityRole="button"
                  accessibilityLabel={`${index + 1}. ${item.country}, ${formatBarDuration(ms)}, ${item.active_users} of ${item.total_users} active, ${formatPercent(item.adoption_percent)} adoption`}
                  style={({ pressed }) => [
                    styles.countryRow,
                    !isLast && styles.countryRowBorder,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.rankText}>{index + 1}</Text>
                  <View style={styles.countryMid}>
                    <View style={styles.topLine}>
                      <Text style={styles.countryName} numberOfLines={1}>{item.country}</Text>
                      <Text style={styles.durationText}>
                        {formatBarDuration(ms, { showMinutes: false })}
                      </Text>
                    </View>
                    <View style={styles.barTrack}>
                      {widthPct > 0 && (
                        <View style={[styles.barFillGreen, { width: `${widthPct}%` }]} />
                      )}
                    </View>
                    <Text style={styles.subText}>
                      {formatNumber(item.active_users)}/{formatNumber(item.total_users)} active ·{' '}
                      {formatPercent(item.adoption_percent)} adoption
                    </Text>
                  </View>
                  <Text style={styles.chevron}>›</Text>
                </Pressable>
              );
            })}
          </View>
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
  topHeader: {
    paddingHorizontal: 0,
    paddingTop: 0,
    marginBottom: 4,
  },
  header: {
    marginBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: DASH.text,
    letterSpacing: 0.3,
  },
  headerTitleRed: {
    color: DASH.blue,
  },
  listCard: {
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 18,
    overflow: 'hidden',
  },
  countryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
  },
  countryRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: DASH.border,
  },
  rankText: {
    width: 16,
    fontSize: 13,
    color: DASH.textSub,
    fontWeight: '500',
  },
  countryMid: {
    flex: 1,
    gap: 6,
  },
  topLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  countryName: {
    fontSize: 14,
    fontWeight: '600',
    color: DASH.text,
    flex: 1,
  },
  durationText: {
    fontSize: 13,
    fontWeight: '500',
    color: DASH.textSub,
    marginLeft: 8,
  },
  barTrack: {
    height: 8,
    backgroundColor: DASH.track,
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFillGreen: {
    height: '100%',
    backgroundColor: DASH.green,
    borderRadius: 999,
  },
  subText: {
    fontSize: 12,
    color: DASH.textSub,
  },
  chevron: {
    fontSize: 16,
    color: DASH.textMuted,
  },
  pressed: {
    opacity: 0.72,
  },
});
