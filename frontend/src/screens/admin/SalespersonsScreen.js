import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, ScrollView, RefreshControl, Pressable, StyleSheet,
} from 'react-native';
import { adminApi } from '../../services/apiClient';
import { AppHeader, Banner, EmptyState, ErrorState, LoadingState } from '../../components/Common';
import { PeopleIcon } from '../../components/Icons';
import { DASH, SalespersonRow } from '../../components/DashboardWidgets';
import { formatNumber } from '../../utils/format';

export function SalespersonsScreen({
  token,
  filters,
  statusFilter = 'all',
  onStatusFilterChange,
  isOffline,
  onSessionExpired,
  onSelectSalesperson,
}) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [state, setState] = useState({ data: null, error: null });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const requestSeq = useRef(0);
  const abortRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadList = useCallback(async ({ isRefresh = false } = {}) => {
    const seq = ++requestSeq.current;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRefresh) setRefreshing(true);
    else if (!state.data) setLoading(true);

    try {
      const response = await adminApi.salespersons(token, {
        period: filters.period,
        country: filters.country,
        status: statusFilter,
        sort: 'usage',
        search: debouncedSearch || undefined,
        page: 1,
        page_size: 50,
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
        error: error.message || 'Could not load salespersons.',
      }));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [token, filters.period, filters.country, statusFilter, debouncedSearch, onSessionExpired]);

  useEffect(() => {
    void loadList();
    return () => { abortRef.current?.abort(); };
  }, [loadList]);

  const counts = state.data?.counts ?? { all: 0, active: 0, inactive: 0 };
  const items = state.data?.items ?? [];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadList({ isRefresh: true })}
          tintColor={DASH.blue}
          colors={[DASH.blue]}
        />
      }
    >
      <View style={styles.inner}>
        <AppHeader brandSuffix="analytics" style={styles.topHeader} />
        <View style={styles.header}>
          <Text style={styles.headerTitle}>
            SALES <Text style={styles.headerTitleRed}>TEAM</Text>
          </Text>
        </View>

        {/* Search Input */}
        <View style={styles.searchBox}>
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search salesperson"
            placeholderTextColor={DASH.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search salesperson"
            style={styles.searchInput}
          />
          {!!searchInput && (
            <Pressable onPress={() => setSearchInput('')} hitSlop={8}>
              <Text style={styles.clearText}>✕</Text>
            </Pressable>
          )}
        </View>

        {/* All / Active / Inactive Pills */}
        <View style={styles.pillsRow}>
          {[
            { key: 'all', label: `All ${formatNumber(counts.all)}` },
            { key: 'active', label: `Active ${formatNumber(counts.active)}` },
            { key: 'inactive', label: `Inactive ${formatNumber(counts.inactive)}` },
          ].map((item) => {
            const selected = statusFilter === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => onStatusFilterChange(item.key)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={({ pressed }) => [
                  styles.pill,
                  selected && styles.pillSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.pillText, selected && styles.pillTextSelected]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isOffline && (
          <Banner
            tone="warning"
            title="Offline"
            message="Showing previously loaded salespersons."
            actionLabel="Retry"
            onAction={() => loadList({ isRefresh: true })}
          />
        )}

        {loading && !state.data ? (
          <View style={styles.listCard}>
            <LoadingState label="Loading salespersons..." />
          </View>
        ) : state.error && !state.data ? (
          <View style={styles.listCard}>
            <ErrorState message={state.error} onRetry={() => loadList({ isRefresh: true })} />
          </View>
        ) : items.length === 0 ? (
          <View style={styles.listCard}>
            <EmptyState
              title="No salespersons found"
              message={
                debouncedSearch || statusFilter !== 'all' || filters.country
                  ? 'No salespersons match the selected filters.'
                  : 'No registered salespersons found.'
              }
            />
          </View>
        ) : (
          <View style={styles.listCard}>
            {items.map((person, index) => (
              <SalespersonRow
                key={person.user_id}
                person={person}
                isLast={index === items.length - 1}
                onPress={() => onSelectSalesperson(person.user_id)}
              />
            ))}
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
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 999,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
    color: DASH.text,
  },
  clearText: {
    fontSize: 13,
    color: DASH.textSub,
    paddingLeft: 8,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
  },
  pillSelected: {
    backgroundColor: DASH.blue,
    borderColor: DASH.blue,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
    color: DASH.textSub,
  },
  pillTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  listCard: {
    backgroundColor: DASH.cardBg,
    borderWidth: 1,
    borderColor: DASH.border,
    borderRadius: 18,
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.72,
  },
});
