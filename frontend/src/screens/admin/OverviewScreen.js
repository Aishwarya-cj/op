import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, RefreshControl, Pressable, StyleSheet,
} from 'react-native';
import { adminApi } from '../../services/apiClient';
import { AppHeader, Banner, EmptyState, ErrorState, LoadingState } from '../../components/Common';
import { BarChartIcon, ClockAlertIcon, MoreIcon } from '../../components/Icons';
import {
  DASH, PeriodPills, CountrySelectBox, SummaryKpiGrid, FeatureUsageCard, AdminMenuModal,
} from '../../components/DashboardWidgets';
import { formatBarDuration, formatNumber } from '../../utils/format';

export function OverviewScreen({
  token,
  admin,
  filters,
  filterOptions,
  onFiltersChange,
  isOffline,
  onSessionExpired,
  onOpenInactiveSalespersons,
  onViewAllCountries,
  onSelectCountry,
  onOpenTrackingPoc,
  onDeveloperLocalReset,
  onSignOut,
}) {
  const [overviewState, setOverviewState] = useState({ data: null, error: null });
  const [breakdownState, setBreakdownState] = useState({ data: null, error: null });
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const requestSeq = useRef(0);
  const abortRef = useRef(null);

  const loadAll = useCallback(async ({ isRefresh = false } = {}) => {
    const seq = ++requestSeq.current;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRefresh) setRefreshing(true);
    else if (!overviewState.data) setInitialLoading(true);

    const scope = { period: filters.period, country: filters.country };
    const [ov, br] = await Promise.allSettled([
      adminApi.overview(token, scope, controller.signal),
      adminApi.breakdown(token, { period: filters.period }, controller.signal),
    ]);

    if (seq !== requestSeq.current) return;

    const expired = [ov, br].find(
      (r) => r.status === 'rejected' && (r.reason?.kind === 'expired' || r.reason?.kind === 'auth')
    );
    if (expired) {
      onSessionExpired(expired.reason.message);
      return;
    }

    if (ov.status === 'fulfilled') {
      setOverviewState({ data: ov.value.data, error: null });
    } else if (ov.reason?.kind !== 'aborted') {
      setOverviewState((prev) => ({
        ...prev,
        error: ov.reason?.message || 'Could not load overview analytics.',
      }));
    }

    if (br.status === 'fulfilled') {
      setBreakdownState({ data: br.value.data, error: null });
    } else if (br.reason?.kind !== 'aborted') {
      setBreakdownState((prev) => ({
        ...prev,
        error: br.reason?.message || 'Could not load country usage.',
      }));
    }

    setInitialLoading(false);
    setRefreshing(false);
  }, [token, filters.period, filters.country, onSessionExpired]);

  useEffect(() => {
    void loadAll();
    return () => { abortRef.current?.abort(); };
  }, [loadAll]);

  const summary = overviewState.data?.summary;
  const countries = breakdownState.data?.countries ?? [];
  const visibleCountries = filters.country
    ? countries.filter((c) => c.country === filters.country)
    : countries.slice(0, 5);
  const maxCountryMs = Math.max(0, ...visibleCountries.map((c) => c.foreground_ms ?? 0));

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
          onRefresh={() => loadAll({ isRefresh: true })}
          tintColor={DASH.blue}
          colors={[DASH.blue]}
        />
      }
    >
      <View style={styles.inner}>
        <AppHeader
          brandSuffix="analytics"
          style={styles.topHeader}
          right={
            <Pressable
              onPress={() => setMenuOpen(true)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Admin menu and actions"
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <MoreIcon color={DASH.text} size={17} />
            </Pressable>
          }
        />
        <View style={styles.titleBlock}>
          <Text style={styles.headerTitle}>
            USAGE <Text style={styles.headerTitleRed}>ANALYTICS</Text>
          </Text>
          <Text style={styles.headerSub}>Organization-wide adoption & feature engagement</Text>
        </View>

        {/* Date Filter Pills */}
        <PeriodPills
          value={filters.period}
          onChange={(period) => onFiltersChange({ ...filters, period })}
        />

        {/* Country Filter */}
        <CountrySelectBox
          value={filters.country}
          countries={filterOptions?.countries ?? countries}
          onChange={(country) => onFiltersChange({ ...filters, country, subsidiary: null })}
        />

        {isOffline && (
          <Banner
            tone="warning"
            title="Offline"
            message="Showing previously loaded analytics. Reconnect and pull to refresh."
            actionLabel="Retry"
            onAction={() => loadAll({ isRefresh: true })}
          />
        )}

        {initialLoading && !overviewState.data ? (
          <View style={styles.sectionCard}>
            <LoadingState label="Loading analytics..." />
          </View>
        ) : overviewState.error && !overviewState.data ? (
          <View style={styles.sectionCard}>
            <ErrorState message={overviewState.error} onRetry={() => loadAll({ isRefresh: true })} />
          </View>
        ) : summary && (
          <>
            {/* 2x2 Summary KPI Grid */}
            <SummaryKpiGrid
              totalUsers={summary.total_salespersons}
              avgUsageMs={avgUsagePerUser}
              activeUsers={summary.active_salespersons}
              inactiveUsers={summary.inactive_salespersons}
            />

            {/* Clickable Inactive Salespersons Alert */}
            {summary.inactive_salespersons > 0 && (
              <Pressable
                onPress={onOpenInactiveSalespersons}
                accessibilityRole="button"
                accessibilityLabel={`${summary.inactive_salespersons} inactive salespersons, tap to view`}
                style={({ pressed }) => [styles.inactiveAlert, pressed && styles.pressed]}
              >
                <View style={styles.inactiveAlertLeft}>
                  <ClockAlertIcon color={DASH.redText} size={16} />
                  <Text style={styles.inactiveAlertText}>
                    {formatNumber(summary.inactive_salespersons)}{' '}
                    {summary.inactive_salespersons === 1 ? 'inactive salesperson' : 'inactive salespersons'}
                  </Text>
                </View>
                <Text style={styles.inactiveAlertChevron}>›</Text>
              </Pressable>
            )}

            {/* Feature Usage */}
            <FeatureUsageCard
              title="Feature usage"
              features={overviewState.data?.features ?? []}
              pdfExports={summary.pdf_exports ?? 0}
              detailedFormat={false}
            />

            {/* Country Usage */}
            <View style={styles.sectionCard}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.sectionTitle}>Country usage</Text>
                <Pressable
                  onPress={onViewAllCountries}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="View all countries"
                >
                  <Text style={styles.viewAllText}>View all</Text>
                </Pressable>
              </View>

              {breakdownState.error && !breakdownState.data ? (
                <ErrorState compact message={breakdownState.error} onRetry={() => loadAll({ isRefresh: true })} />
              ) : visibleCountries.length === 0 ? (
                <EmptyState title="No country data" message="No registered salespersons found." />
              ) : (
                <View style={styles.countryList}>
                  {visibleCountries.map((c) => {
                    const ms = c.foreground_ms ?? 0;
                    const ratio = maxCountryMs > 0 ? ms / maxCountryMs : 0;
                    const widthPct = ms > 0 ? Math.max(8, Math.round(ratio * 100)) : 0;
                    return (
                      <Pressable
                        key={c.country}
                        onPress={() => onSelectCountry(c.country)}
                        accessibilityRole="button"
                        accessibilityLabel={`${c.country}: ${formatBarDuration(ms)}`}
                        style={({ pressed }) => [styles.countryRow, pressed && styles.pressed]}
                      >
                        <Text style={styles.countryName} numberOfLines={1}>{c.country}</Text>
                        <View style={styles.barTrack}>
                          {widthPct > 0 && (
                            <View style={[styles.barFillGreen, { width: `${widthPct}%` }]} />
                          )}
                        </View>
                        <Text style={styles.countryDuration}>
                          {formatBarDuration(ms, { showMinutes: false })}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          </>
        )}
      </View>

      <AdminMenuModal
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        admin={admin}
        onRefresh={() => loadAll({ isRefresh: true })}
        onOpenTrackingPoc={onOpenTrackingPoc}
        onDeveloperLocalReset={onDeveloperLocalReset}
        onSignOut={onSignOut}
      />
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
  titleBlock: {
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
  headerSub: {
    fontSize: 12,
    color: DASH.textSub,
    marginTop: 2,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inactiveAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: DASH.redPillBg,
    borderWidth: 1,
    borderColor: DASH.redPillBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
  },
  inactiveAlertLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inactiveAlertText: {
    fontSize: 13,
    fontWeight: '600',
    color: DASH.redText,
  },
  inactiveAlertChevron: {
    fontSize: 18,
    color: DASH.redText,
    fontWeight: '600',
  },
  sectionCard: {
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: DASH.text,
  },
  viewAllText: {
    fontSize: 12,
    fontWeight: '600',
    color: DASH.blue,
  },
  countryList: {
    gap: 11,
  },
  countryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  countryName: {
    width: 96,
    fontSize: 13,
    color: DASH.textSub,
  },
  barTrack: {
    flex: 1,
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
  countryDuration: {
    width: 50,
    fontSize: 12,
    color: DASH.textSub,
    textAlign: 'right',
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.72,
  },
});
