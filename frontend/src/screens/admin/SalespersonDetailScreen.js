import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, RefreshControl, Pressable, BackHandler, StyleSheet,
} from 'react-native';
import { adminApi } from '../../services/apiClient';
import { Banner, EmptyState, ErrorState, LoadingState } from '../../components/Common';
import { DASH, FeatureUsageCard, periodShortLabel } from '../../components/DashboardWidgets';
import {
  formatDuration, formatNumber, formatRelativeDay, getInitials,
} from '../../utils/format';

export function SalespersonDetailScreen({
  token, userId, filters, isOffline, onSessionExpired, onBack,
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

  const loadDetail = useCallback(async ({ isRefresh = false } = {}) => {
    const seq = ++requestSeq.current;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRefresh) setRefreshing(true);
    else if (!state.data) setLoading(true);

    try {
      const response = await adminApi.salespersonDetail(token, userId, {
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
        error: error.message || 'Could not load salesperson details.',
        notFound: error.kind === 'not_found',
      }));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [token, userId, filters.period, onSessionExpired]);

  useEffect(() => {
    void loadDetail();
    return () => { abortRef.current?.abort(); };
  }, [loadDetail]);

  const data = state.data;
  const isActive = data?.status === 'active';
  const lastTimestamp = data?.last_login?.available && data?.last_login?.at
    ? data.last_login.at
    : data?.last_activity_at;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadDetail({ isRefresh: true })}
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
          accessibilityLabel="Back to salespersons"
          style={({ pressed }) => [styles.backHeader, pressed && styles.pressed]}
        >
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.backTitle}>Salesperson</Text>
        </Pressable>

        {isOffline && (
          <Banner
            tone="warning"
            title="Offline"
            message="Showing previously loaded salesperson details."
            actionLabel="Retry"
            onAction={() => loadDetail({ isRefresh: true })}
          />
        )}

        {loading && !data ? (
          <View style={styles.card}>
            <LoadingState label="Loading salesperson..." />
          </View>
        ) : state.notFound ? (
          <View style={styles.card}>
            <EmptyState
              title="Salesperson not found"
              message="This salesperson account does not exist."
              actionLabel="Back"
              onAction={onBack}
            />
          </View>
        ) : state.error && !data ? (
          <View style={styles.card}>
            <ErrorState message={state.error} onRetry={() => loadDetail({ isRefresh: true })} />
          </View>
        ) : data && (
          <>
            {/* Profile Summary Card */}
            <View style={styles.profileCard}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{getInitials(data.salesperson.name)}</Text>
              </View>
              <View style={styles.profileMid}>
                <Text style={styles.profileName} numberOfLines={1}>{data.salesperson.name}</Text>
                <Text style={styles.profileCountry} numberOfLines={1}>{data.salesperson.country}</Text>
              </View>
              <View style={[styles.statusPill, isActive ? styles.statusPillActive : styles.statusPillInactive]}>
                <Text style={[styles.statusPillText, isActive ? styles.statusTextActive : styles.statusTextInactive]}>
                  {isActive ? 'Active' : 'Inactive'}
                </Text>
              </View>
            </View>

            {/* 3 Metric Boxes: Usage | Sessions | Last login */}
            <View style={styles.metricsRow}>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Usage</Text>
                <Text style={styles.metricValue}>{formatDuration(data.summary.foreground_ms)}</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Sessions</Text>
                <Text style={styles.metricValue}>{formatNumber(data.summary.sessions)}</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>
                  {data.last_login?.available ? 'Last login' : 'Last activity'}
                </Text>
                <Text style={styles.metricValueSmall}>
                  {formatRelativeDay(lastTimestamp)}
                </Text>
              </View>
            </View>

            {/* Feature Usage for Selected Date Range */}
            <FeatureUsageCard
              title={`Feature usage · ${periodShortLabel(filters.period)}`}
              features={data.features ?? []}
              pdfExports={data.summary.pdf_exports ?? 0}
              detailedFormat
            />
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
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: DASH.metricBg,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    gap: 12,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: DASH.avatarBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: DASH.avatarText,
  },
  profileMid: {
    flex: 1,
  },
  profileName: {
    fontSize: 15,
    fontWeight: '600',
    color: DASH.text,
  },
  profileCountry: {
    fontSize: 12,
    color: DASH.textSub,
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusPillActive: {
    backgroundColor: DASH.greenPillBg,
  },
  statusPillInactive: {
    backgroundColor: DASH.redPillBg,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  statusTextActive: {
    color: DASH.greenText,
  },
  statusTextInactive: {
    color: DASH.redText,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  metricBox: {
    flex: 1,
    backgroundColor: DASH.metricBg,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    justifyContent: 'space-between',
  },
  metricLabel: {
    fontSize: 12,
    color: DASH.textSub,
    marginBottom: 4,
  },
  metricValue: {
    fontSize: 17,
    fontWeight: '700',
    color: DASH.text,
  },
  metricValueSmall: {
    fontSize: 15,
    fontWeight: '700',
    color: DASH.text,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.72,
  },
});
