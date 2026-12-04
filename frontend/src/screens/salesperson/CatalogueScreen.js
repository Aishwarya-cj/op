import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, Image, FlatList, Pressable, ScrollView, Modal, StyleSheet,
} from 'react-native';
import { SalesHeader, Card, EmptyState } from '../../components/Common';
import { SearchIcon, MicIcon, FilterLinesIcon } from '../../components/Icons';
import { CATALOGUE_PRODUCTS, searchProducts } from '../../data/catalogue';
import { getProductImage } from '../../data/productImages';
import { getSeriesOfflineStatus } from '../../models/modelManager';

export function CatalogueScreen({
  initialQuery = '',
  onOpenProduct,
  onBack,
  onOpenProfile,
}) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedSeries, setSelectedSeries] = useState('BP-15C Series');
  const [offlineMap, setOfflineMap] = useState({});
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [initialQuery]);

  const seriesTabs = useMemo(() => {
    const seriesList = Array.from(new Set(CATALOGUE_PRODUCTS.map((p) => `${p.series} Series`)));
    return ['All Models', ...seriesList];
  }, []);

  const products = useMemo(() => {
    const base = searchProducts({ query, category: 'All' });
    if (selectedSeries === 'All Models') return base;
    const rawSeries = selectedSeries.replace(/\s+Series$/, '');
    return base.filter((p) => p.series === rawSeries);
  }, [query, selectedSeries]);

  useEffect(() => {
    let active = true;
    Promise.all(
      CATALOGUE_PRODUCTS.map(async (p) => {
        const status = await getSeriesOfflineStatus(p.id).catch(() => null);
        return [p.id, status];
      })
    ).then((entries) => {
      if (active) setOfflineMap(Object.fromEntries(entries));
    });
    return () => { active = false; };
  }, [products.length]);

  const bp15Status = offlineMap['BP-15C'];
  const anyPendingDownload = !bp15Status?.readyOffline;

  return (
    <View style={styles.screen}>
      <SalesHeader
        onBack={onBack}
        backLabel="Account and sign out"
        backIcon="arrow"
        onPressNotifications={() => setNotifOpen(true)}
        hasNotificationDot={anyPendingDownload}
        onPressProfile={onOpenProfile}
      />

      <View style={styles.topSection}>
        <Text style={styles.heading}>SELECT YOUR MFP MODEL</Text>

        {/* Search Bar matching Reference 2 */}
        <View style={styles.searchBar}>
          <SearchIcon color="#9CA3AF" size={16} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search by model, speed, or specs..."
            placeholderTextColor="#9CA3AF"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search product catalogue"
            style={styles.searchInput}
          />
          {query ? (
            <Pressable
              onPress={() => setQuery('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <Text style={styles.clearText}>✕</Text>
            </Pressable>
          ) : (
            <View style={styles.searchIconsRight}>
              <MicIcon color="#9CA3AF" size={15} />
              <View style={styles.searchDivider} />
              <FilterLinesIcon color="#9CA3AF" size={15} />
            </View>
          )}
        </View>

        {/* Dynamic Model Count Pill */}
        <View style={styles.countPill}>
          <View style={styles.countDot} />
          <Text style={styles.countPillText}>
            {products.length} {products.length === 1 ? 'MODEL AVAILABLE' : 'MODELS AVAILABLE'}
          </Text>
        </View>

        {/* Horizontally Scrollable Series Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}
        >
          {seriesTabs.map((tab) => {
            const active = selectedSeries === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => setSelectedSeries(tab)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.seriesPill,
                  active && styles.seriesPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.seriesPillText, active && styles.seriesPillTextActive]}>
                  {tab}
                </Text>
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
              title="No matching models"
              message="No MFP models match your current search or filter."
              actionLabel="Reset filters"
              onAction={() => { setQuery(''); setSelectedSeries('All Models'); }}
            />
          </Card>
        }
        renderItem={({ item, index }) => {
          const disk = offlineMap[item.id];
          const readyOffline = Boolean(disk?.readyOffline);
          const verified = disk?.verifiedCount ?? 0;
          const total = disk?.totalFiles ?? item.modelFiles?.length ?? 4;

          return (
            <Pressable
              onPress={() => onOpenProduct(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Select ${item.modelNumber}`}
              style={({ pressed }) => [
                styles.modelCard,
                index === 0 && styles.modelCardActive,
                pressed && styles.pressed,
              ]}
            >
              <Pressable
                onPress={() => onOpenProduct(item.id)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.modelNumber} configurator`}
                style={({ pressed }) => [styles.thumbContainer, pressed && styles.pressed]}
              >
                <Image
                  source={getProductImage(item.id)}
                  style={styles.thumbImage}
                  resizeMode="contain"
                />
              </Pressable>

              <View style={styles.cardContent}>
                <View style={styles.titleRow}>
                  <Text style={styles.modelNumber}>{item.modelNumber}</Text>
                  <View style={styles.ppmBadge}>
                    <Text style={styles.ppmBadgeText}>{total} GLBs</Text>
                  </View>
                </View>

                <Text style={styles.cardSubtitle} numberOfLines={1}>
                  {item.category} · {item.accessories.length} Modules
                </Text>

                <View style={styles.designTag}>
                  <Text style={styles.designTagText}>3D & Offline AR Ready</Text>
                </View>

                <View style={styles.cardDivider} />

                <View
                  style={[
                    styles.statusTag,
                    readyOffline ? styles.statusTagReady : styles.statusTagPending,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusTagText,
                      readyOffline ? styles.statusTagTextReady : styles.statusTagTextPending,
                    ]}
                  >
                    {readyOffline
                      ? 'READY OFFLINE'
                      : verified > 0
                        ? `${verified}/${total} SAVED`
                        : 'ONLINE PREVIEW'}
                  </Text>
                </View>
              </View>
            </Pressable>
          );
        }}
      />

      {/* Notification / Offline Status Modal triggered by Header Bell */}
      <Modal visible={notifOpen} transparent animationType="fade" onRequestClose={() => setNotifOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setNotifOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Model Storage Status</Text>
            <Text style={styles.modalBody}>
              {bp15Status?.readyOffline
                ? 'BP-15C (all 4 GLB files) is saved locally and ready for offline 3D and AR.'
                : `BP-15C has ${bp15Status?.verifiedCount ?? 0} of ${bp15Status?.totalFiles ?? 4} GLB files downloaded. Open BP-15C to Download All for offline AR.`}
            </Text>
            <Pressable
              onPress={() => setNotifOpen(false)}
              style={styles.modalCloseBtn}
            >
              <Text style={styles.modalCloseText}>Close</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FAF8F6' },
  topSection: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  heading: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
    letterSpacing: 0.2,
    marginBottom: 12,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 46,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E8E5E1',
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#111827',
    paddingVertical: 0,
  },
  clearText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#9CA3AF',
    paddingHorizontal: 4,
  },
  searchIconsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchDivider: {
    width: 1,
    height: 18,
    backgroundColor: '#E5E7EB',
  },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: '#FDF0F1',
    borderWidth: 1,
    borderColor: '#F6CFD4',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    marginTop: 12,
  },
  countDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E57382',
  },
  countPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#D91632',
    letterSpacing: 0.4,
  },
  tabsRow: {
    gap: 8,
    paddingTop: 12,
    paddingBottom: 6,
  },
  seriesPill: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#ECE9E5',
  },
  seriesPillActive: {
    backgroundColor: '#E61938',
    borderColor: '#E61938',
    shadowColor: '#D91632',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  seriesPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#374151',
  },
  seriesPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 24,
  },
  modelCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#ECE9E5',
    padding: 14,
    marginBottom: 14,
    shadowColor: '#111827',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  modelCardActive: {
    borderColor: '#D91632',
    borderWidth: 1.6,
    shadowColor: '#D91632',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 3,
  },
  thumbContainer: {
    width: 104,
    height: 104,
    borderRadius: 14,
    backgroundColor: '#F8F7F6',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
  },
  thumbImage: {
    width: 92,
    height: 92,
  },
  cardContent: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modelNumber: {
    fontSize: 17,
    fontWeight: '900',
    color: '#111827',
    letterSpacing: 0.2,
  },
  ppmBadge: {
    backgroundColor: '#FDF0F1',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  ppmBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#D91632',
  },
  cardSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 3,
  },
  designTag: {
    alignSelf: 'flex-start',
    backgroundColor: '#F3F2F0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    marginTop: 7,
  },
  designTagText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#525866',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#F1EFEC',
    marginVertical: 9,
  },
  statusTag: {
    alignSelf: 'flex-start',
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusTagReady: {
    backgroundColor: '#EAF7EF',
  },
  statusTagPending: {
    backgroundColor: '#FDF0F1',
  },
  statusTagText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  statusTagTextReady: {
    color: '#147A3C',
  },
  statusTagTextPending: {
    color: '#D91632',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.4)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    gap: 10,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  modalBody: {
    fontSize: 13,
    color: '#4B5563',
    lineHeight: 19,
  },
  modalCloseBtn: {
    alignSelf: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F3F2F0',
    marginTop: 4,
  },
  modalCloseText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
  },
  pressed: { opacity: 0.8 },
});
