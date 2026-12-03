import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, View, Text, Pressable, ActivityIndicator, Platform,
  StatusBar as RNStatusBar, AppState, StyleSheet,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import NetInfo from '@react-native-community/netinfo';
import { startAutoSync } from './src/sync/autoSync';
import { registerBackgroundSync } from './src/sync/backgroundSync';
import {
  setSyncAuthContext, resetSyncEngineCache, subscribeSyncEvents, consumePendingSyncNotice,
} from './src/sync/syncService';
import {
  startSessionTracking, setTrackedUser, closeTrackedSession,
} from './src/tracking/sessionTracking';
import { resetLocalAnalyticsDatabase } from './src/storage/localDatabase';
import { COLORS, SPACING } from './src/theme';
import { DASH } from './src/components/DashboardWidgets';
import { SyncStatusBar } from './src/components/SyncStatusBar';
import { authApi, adminApi } from './src/services/apiClient';
import {
  saveAuthSession, loadAuthSession, clearAuthSession, canUseOfflineSalespersonSession,
} from './src/storage/authStorage';
import { reconcilePendingPdfAnalytics } from './src/services/pdfExportService';
import {
  BarChartIcon, GlobeIcon, HomeIcon, PeopleIcon, ProductsIcon, QuoteIcon,
} from './src/components/Icons';
import { LoginScreen } from './src/screens/auth/LoginScreen';
import { OverviewScreen } from './src/screens/admin/OverviewScreen';
import { SalespersonsScreen } from './src/screens/admin/SalespersonsScreen';
import { SalespersonDetailScreen } from './src/screens/admin/SalespersonDetailScreen';
import { CountriesScreen } from './src/screens/admin/CountriesScreen';
import { CountryDetailScreen } from './src/screens/admin/CountryDetailScreen';
import { TrackingPocScreen } from './src/screens/dev/TrackingPocScreen';
import { SalespersonHomeScreen } from './src/screens/salesperson/SalespersonHomeScreen';
import { CatalogueScreen } from './src/screens/salesperson/CatalogueScreen';
import { ProductDetailScreen } from './src/screens/salesperson/ProductDetailScreen';
import { ProductConfigScreen } from './src/screens/salesperson/ProductConfigScreen';
import { Product3DViewerScreen } from './src/screens/salesperson/Product3DViewerScreen';
import { QuotesScreen } from './src/screens/salesperson/QuotesScreen';
import { SalespersonProfileScreen } from './src/screens/salesperson/SalespersonProfileScreen';

const INITIAL_FILTERS = { period: 'last_7_days', country: null, subsidiary: null };

// 3-tab admin navigation matching the reference screenshots (Overview, Salespersons, Countries)
const ADMIN_TABS = [
  { key: 'overview', label: 'Overview', Icon: BarChartIcon },
  { key: 'salespersons', label: 'Salespersons', Icon: PeopleIcon },
  { key: 'countries', label: 'Countries', Icon: GlobeIcon },
];

const SALESPERSON_TABS = [
  { key: 'home', label: 'Home', Icon: HomeIcon },
  { key: 'products', label: 'Products', Icon: ProductsIcon },
  { key: 'quotes', label: 'Quotes', Icon: QuoteIcon },
  { key: 'profile', label: 'Profile', Icon: PeopleIcon },
];

export default function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState(null); // { token, expiresAt, role, account, offline }
  const [authNotice, setAuthNotice] = useState('');
  const [isOffline, setIsOffline] = useState(false);

  // Admin navigation state
  const [adminTab, setAdminTab] = useState('overview');
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [filterOptions, setFilterOptions] = useState(null);
  const [salespersonStatusFilter, setSalespersonStatusFilter] = useState('all');
  const [selectedSalespersonId, setSelectedSalespersonId] = useState(null);
  const [selectedCountry, setSelectedCountry] = useState(null);
  const [showTrackingPoc, setShowTrackingPoc] = useState(false);

  // Salesperson navigation state
  const [salesTab, setSalesTab] = useState('home');
  const [catalogueQuery, setCatalogueQuery] = useState('');
  const [activeProductId, setActiveProductId] = useState(null);
  const [configuringProductId, setConfiguringProductId] = useState(null);
  const [viewing3D, setViewing3D] = useState(null); // { productId, selectedAccessoryIds } | null

  const [autoSyncState, setAutoSyncState] = useState({
    message: 'Checking schedule...',
    backgroundMessage: 'Registering background backup...',
    result: 'idle',
    counts: null,
    sync: null,
  });
  const [syncUploading, setSyncUploading] = useState(false);
  const [syncNotice, setSyncNotice] = useState(null); // { id, kind, message } | null

  const activeSalespersonIdRef = useRef(null);
  const stopAutoSyncRef = useRef(null);
  const noticeTimerRef = useRef(null);
  const shownNoticeIdsRef = useRef(new Set());

  const dismissSyncNotice = useCallback(() => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setSyncNotice(null);
  }, []);

  const showSyncNotice = useCallback(({ id, kind, message }) => {
    if (!message) return;
    if (id && shownNoticeIdsRef.current.has(id)) return;
    if (id) shownNoticeIdsRef.current.add(id);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setSyncNotice({ id: id ?? String(Date.now()), kind, message });
    noticeTimerRef.current = setTimeout(() => {
      setSyncNotice(null);
      noticeTimerRef.current = null;
    }, 4500);
  }, []);

  const startRootAutoSync = useCallback(() => {
    if (stopAutoSyncRef.current) stopAutoSyncRef.current();
    stopAutoSyncRef.current = startAutoSync(
      ({ message, result, counts, sync }) => {
        setAutoSyncState((prev) => ({
          ...prev,
          message: message ?? prev.message,
          result: result ?? prev.result,
          counts: counts ?? prev.counts,
          sync: sync ?? prev.sync,
        }));
      },
      () => activeSalespersonIdRef.current
    );
  }, []);

  // Register background sync, auto-sync, and NetInfo ONCE for the entire app.
  useEffect(() => {
    let mounted = true;
    registerBackgroundSync()
      .then(() => {
        if (mounted) {
          setAutoSyncState((prev) => ({
            ...prev, backgroundMessage: 'Registered; OS controls execution timing.',
          }));
        }
      })
      .catch((e) => {
        if (mounted) setAutoSyncState((prev) => ({ ...prev, backgroundMessage: e.message }));
      });

    startRootAutoSync();

    const unsubNet = NetInfo.addEventListener((state) => {
      if (!mounted) return;
      setIsOffline(state.isConnected === false || state.isInternetReachable === false);
    });

    const unsubSyncEvents = subscribeSyncEvents((event) => {
      if (!mounted) return;
      if (!event?.userId || event.userId !== activeSalespersonIdRef.current) return;
      if (event.type === 'upload_start') {
        dismissSyncNotice();
        setSyncUploading(true);
      } else if (event.type === 'upload_end') {
        setSyncUploading(false);
        if (event.shouldNotify && event.message) {
          showSyncNotice({
            id: event.noticeId,
            kind: event.status === 'success' ? 'success' : event.status,
            message: event.message,
          });
        }
      }
    });

    return () => {
      mounted = false;
      stopAutoSyncRef.current?.();
      stopAutoSyncRef.current = null;
      unsubNet();
      unsubSyncEvents();
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [startRootAutoSync, dismissSyncNotice, showSyncNotice]);

  // Restore saved session on launch (with explicit offline salesperson policy).
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const stored = await loadAuthSession();
        if (!stored?.token) return;
        try {
          const response = await authApi.me(stored.token);
          if (!mounted) return;
          const next = {
            token: stored.token,
            expiresAt: response.data.expires_at,
            role: response.data.role,
            account: response.data.account,
            offline: false,
          };
          await saveAuthSession(next);
          setSession(next);
        } catch (error) {
          if (!mounted) return;
          if (error.kind === 'expired' || error.kind === 'auth' || error.kind === 'forbidden') {
            await clearAuthSession();
            setAuthNotice(error.message || 'Your session expired. Sign in again.');
          } else if (canUseOfflineSalespersonSession(stored)) {
            setSession({
              token: stored.token,
              expiresAt: stored.expiresAt,
              role: 'salesperson',
              account: stored.account,
              offline: true,
            });
          } else {
            setAuthNotice('Connect to the internet to sign in.');
          }
        }
      } finally {
        if (mounted) setBooting(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  // Bind session tracking & sync ownership to authenticated salesperson ONLY.
  useEffect(() => {
    if (session?.role === 'salesperson' && session.account?.user_id) {
      const userId = session.account.user_id;
      activeSalespersonIdRef.current = userId;
      setTrackedUser(session.account);
      setSyncAuthContext({ userId, token: session.token });
      const stopTracking = startSessionTracking();
      reconcilePendingPdfAnalytics(userId).catch(() => {});

      const checkBackgroundNotice = () => {
        consumePendingSyncNotice(userId)
          .then((notice) => {
            if (notice && activeSalespersonIdRef.current === userId) {
              showSyncNotice({ id: notice.noticeId, kind: notice.kind, message: notice.message });
            }
          })
          .catch(() => {});
      };
      checkBackgroundNotice();
      const appSub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') checkBackgroundNotice();
      });

      return () => {
        stopTracking();
        appSub.remove();
      };
    }

    activeSalespersonIdRef.current = null;
    setTrackedUser(null);
    setSyncAuthContext(null);
    setSyncUploading(false);
    dismissSyncNotice();
    return undefined;
  }, [session?.role, session?.account?.user_id, session?.token, showSyncNotice, dismissSyncNotice]);

  // Load admin filter options whenever signed in as admin.
  useEffect(() => {
    if (session?.role !== 'admin' || !session.token) {
      setFilterOptions(null);
      return undefined;
    }
    const controller = new AbortController();
    adminApi.filters(session.token, controller.signal)
      .then((res) => setFilterOptions(res.data))
      .catch((error) => {
        if (error.kind === 'expired' || error.kind === 'auth') {
          handleSessionExpired(error.message);
        }
      });
    return () => controller.abort();
  }, [session?.role, session?.token]);

  const resetUiState = useCallback(() => {
    setSession(null);
    setFilterOptions(null);
    setFilters(INITIAL_FILTERS);
    setSalespersonStatusFilter('all');
    setSelectedSalespersonId(null);
    setSelectedCountry(null);
    setShowTrackingPoc(false);
    setAdminTab('overview');
    setSalesTab('home');
    setCatalogueQuery('');
    setActiveProductId(null);
    setConfiguringProductId(null);
    setViewing3D(null);
    setSyncUploading(false);
    dismissSyncNotice();
    shownNoticeIdsRef.current.clear();
  }, [dismissSyncNotice]);

  const handleSessionExpired = useCallback(async (message) => {
    await closeTrackedSession().catch(() => {});
    setSyncAuthContext(null);
    activeSalespersonIdRef.current = null;
    await clearAuthSession();
    resetUiState();
    setAuthNotice(message || 'Your session expired. Sign in again.');
  }, [resetUiState]);

  const handleSignedIn = useCallback(async (data) => {
    const next = {
      token: data.token,
      expiresAt: data.expires_at,
      role: data.role,
      account: data.account,
      offline: false,
    };
    await saveAuthSession(next);
    setAuthNotice('');
    setSession(next);
    setAdminTab('overview');
    setSalesTab('home');
    setActiveProductId(null);
    setConfiguringProductId(null);
    setViewing3D(null);
  }, []);

  const handleSignOut = useCallback(async () => {
    const activeToken = session?.token;
    await closeTrackedSession().catch(() => {});
    setSyncAuthContext(null);
    activeSalespersonIdRef.current = null;
    await clearAuthSession();
    resetUiState();
    setAuthNotice('You have been signed out.');
    if (activeToken) {
      authApi.logout(activeToken).catch(() => {});
    }
  }, [session?.token, resetUiState]);

  const handleDeveloperLocalReset = useCallback(async () => {
    stopAutoSyncRef.current?.();
    stopAutoSyncRef.current = null;
    await closeTrackedSession().catch(() => {});
    setSyncAuthContext(null);
    activeSalespersonIdRef.current = null;
    await resetLocalAnalyticsDatabase();
    resetSyncEngineCache();
    await clearAuthSession();
    resetUiState();
    setAuthNotice('Local device analytics data cleared and installation ID rotated.');
    startRootAutoSync();
  }, [resetUiState, startRootAutoSync]);

  const handleSyncSnapshot = useCallback(({ counts, sync, message, result }) => {
    setAutoSyncState((prev) => ({
      ...prev,
      counts: counts ?? prev.counts,
      sync: sync ?? prev.sync,
      message: message ?? prev.message,
      result: result ?? prev.result,
    }));
  }, []);

  const topPadding = Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 0) : 0;

  if (booting) {
    return (
      <SafeAreaView style={[styles.safe, { paddingTop: topPadding }]}>
        <StatusBar style="dark" />
        <View style={styles.bootWrap}>
          <Text style={styles.bootBrand}>SHARP</Text>
          <ActivityIndicator color={COLORS.accent} style={{ marginTop: SPACING.md }} />
          <Text style={styles.bootText}>Checking session...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <View style={styles.loginWrap}>
        <LoginScreen
          onSignedIn={handleSignedIn}
          notice={authNotice}
          isOffline={isOffline}
        />
      </View>
    );
  }

  if (session.role === 'admin' && showTrackingPoc) {
    return (
      <SafeAreaView style={[styles.safe, { paddingTop: topPadding }]}>
        <StatusBar style="dark" />
        <TrackingPocScreen
          autoSyncState={autoSyncState}
          onSyncSnapshot={handleSyncSnapshot}
          onClose={() => setShowTrackingPoc(false)}
        />
      </SafeAreaView>
    );
  }

  // Salesperson Role Experience (preserved)
  if (session.role === 'salesperson') {
    return (
      <SafeAreaView style={[styles.safe, { paddingTop: topPadding }]}>
        <StatusBar style="dark" />
        <SyncStatusBar
          uploading={syncUploading}
          notice={syncNotice}
          onDismiss={dismissSyncNotice}
        />
        <View style={styles.body}>
          {viewing3D ? (
            <Product3DViewerScreen
              productId={viewing3D.productId}
              selectedAccessoryIds={viewing3D.selectedAccessoryIds}
              onBack={() => setViewing3D(null)}
              onConfigure={(id) => {
                setViewing3D(null);
                setConfiguringProductId(id);
              }}
            />
          ) : configuringProductId ? (
            <ProductConfigScreen
              productId={configuringProductId}
              user={session.account}
              onBack={() => setConfiguringProductId(null)}
              onOpen3D={(id, ids) => {
                setConfiguringProductId(null);
                setViewing3D({ productId: id, selectedAccessoryIds: ids });
              }}
              onOpenQuotes={() => {
                setConfiguringProductId(null);
                setViewing3D(null);
                setActiveProductId(null);
                setSalesTab('quotes');
              }}
              onOpenProfile={() => {
                setConfiguringProductId(null);
                setViewing3D(null);
                setActiveProductId(null);
                setSalesTab('profile');
              }}
            />
          ) : activeProductId ? (
            <ProductDetailScreen
              productId={activeProductId}
              user={session.account}
              onBack={() => setActiveProductId(null)}
              onConfigure={(id) => setConfiguringProductId(id)}
              onOpen3D={(id, ids) => setViewing3D({ productId: id, selectedAccessoryIds: ids })}
              onOpenQuotes={() => {
                setActiveProductId(null);
                setViewing3D(null);
                setSalesTab('quotes');
              }}
            />
          ) : salesTab === 'home' ? (
            <SalespersonHomeScreen
              user={session.account}
              isOffline={isOffline}
              isOfflineSession={session.offline}
              autoSyncState={autoSyncState}
              onBrowseProducts={(query) => {
                setCatalogueQuery(query ?? '');
                setSalesTab('products');
              }}
              onOpenProduct={(id) => setActiveProductId(id)}
              onOpenQuotes={() => setSalesTab('quotes')}
            />
          ) : salesTab === 'products' ? (
            <CatalogueScreen
              initialQuery={catalogueQuery}
              onBack={() => setSalesTab('home')}
              onOpenProfile={() => setSalesTab('profile')}
              onOpenProduct={(id) => setActiveProductId(id)}
            />
          ) : salesTab === 'quotes' ? (
            <QuotesScreen
              user={session.account}
              onBrowseProducts={() => setSalesTab('products')}
            />
          ) : (
            <SalespersonProfileScreen
              user={session.account}
              isOffline={isOffline}
              isOfflineSession={session.offline}
              autoSyncState={autoSyncState}
              onSyncSnapshot={handleSyncSnapshot}
              onSignOut={handleSignOut}
            />
          )}
        </View>

        {!configuringProductId && !viewing3D && (
          <View style={styles.tabBar} accessibilityRole="tablist">
            {SALESPERSON_TABS.map(({ key, label, Icon }) => {
              const active = salesTab === key && !activeProductId;
              const color = active ? COLORS.accent : COLORS.textMuted;
              return (
                <Pressable
                  key={key}
                  onPress={() => {
                    setViewing3D(null);
                    setConfiguringProductId(null);
                    setActiveProductId(null);
                    setSalesTab(key);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={label}
                  style={styles.tabItem}
                >
                  <Icon color={color} size={20} />
                  <Text style={[styles.tabLabel, active && styles.tabLabelActive]} numberOfLines={1}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </SafeAreaView>
    );
  }

  // Admin Analytics Dashboard (redesigned to match reference screenshots)
  return (
    <SafeAreaView style={[styles.adminSafe, { paddingTop: topPadding }]}>
      <StatusBar style="dark" />
      <View style={styles.body}>
        {selectedSalespersonId ? (
          <SalespersonDetailScreen
            token={session.token}
            userId={selectedSalespersonId}
            filters={filters}
            isOffline={isOffline}
            onSessionExpired={handleSessionExpired}
            onBack={() => setSelectedSalespersonId(null)}
          />
        ) : selectedCountry ? (
          <CountryDetailScreen
            token={session.token}
            countryName={selectedCountry}
            filters={filters}
            onFiltersChange={setFilters}
            isOffline={isOffline}
            onSessionExpired={handleSessionExpired}
            onBack={() => setSelectedCountry(null)}
            onSelectSalesperson={(userId) => setSelectedSalespersonId(userId)}
          />
        ) : adminTab === 'overview' ? (
          <OverviewScreen
            token={session.token}
            admin={session.account}
            filters={filters}
            filterOptions={filterOptions}
            onFiltersChange={setFilters}
            isOffline={isOffline}
            onSessionExpired={handleSessionExpired}
            onOpenInactiveSalespersons={() => {
              setSalespersonStatusFilter('inactive');
              setAdminTab('salespersons');
            }}
            onViewAllCountries={() => {
              setAdminTab('countries');
            }}
            onSelectCountry={(countryName) => {
              setSelectedCountry(countryName);
            }}
            onOpenTrackingPoc={() => setShowTrackingPoc(true)}
            onDeveloperLocalReset={handleDeveloperLocalReset}
            onSignOut={handleSignOut}
          />
        ) : adminTab === 'salespersons' ? (
          <SalespersonsScreen
            token={session.token}
            filters={filters}
            statusFilter={salespersonStatusFilter}
            onStatusFilterChange={setSalespersonStatusFilter}
            isOffline={isOffline}
            onSessionExpired={handleSessionExpired}
            onSelectSalesperson={(id) => setSelectedSalespersonId(id)}
          />
        ) : (
          <CountriesScreen
            token={session.token}
            filters={filters}
            onFiltersChange={setFilters}
            isOffline={isOffline}
            onSessionExpired={handleSessionExpired}
            onSelectCountry={(countryName) => setSelectedCountry(countryName)}
          />
        )}
      </View>

      <View style={styles.adminTabBar} accessibilityRole="tablist">
        {ADMIN_TABS.map(({ key, label, Icon }) => {
          const active = selectedSalespersonId
            ? key === 'salespersons'
            : selectedCountry
              ? key === 'countries'
              : adminTab === key;
          const color = active ? DASH.blue : DASH.textSub;
          return (
            <Pressable
              key={key}
              onPress={() => {
                setSelectedSalespersonId(null);
                setSelectedCountry(null);
                if (key === 'salespersons' && adminTab !== 'salespersons') {
                  setSalespersonStatusFilter('all');
                }
                setAdminTab(key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              style={styles.tabItem}
            >
              <Icon color={color} size={18} />
              <Text style={[styles.adminTabLabel, active && styles.adminTabLabelActive]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FAF8F6' },
  loginWrap: { flex: 1, backgroundColor: '#FFFFFF' },
  adminSafe: { flex: 1, backgroundColor: DASH.pageBg },
  body: { flex: 1 },
  bootWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: SPACING.xl },
  bootBrand: { fontSize: 22, fontWeight: '900', letterSpacing: 3, color: COLORS.accent },
  bootText: { marginTop: SPACING.sm, fontSize: 13, color: COLORS.textSecondary },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
  },
  adminTabBar: {
    flexDirection: 'row',
    backgroundColor: DASH.cardBg,
    borderTopWidth: 1,
    borderTopColor: DASH.border,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    gap: 4,
  },
  tabLabel: { fontSize: 11, fontWeight: '600', color: COLORS.textMuted },
  tabLabelActive: { color: COLORS.accent, fontWeight: '700' },
  adminTabLabel: { fontSize: 11, fontWeight: '500', color: DASH.textSub },
  adminTabLabelActive: { color: DASH.blue, fontWeight: '600' },
});
