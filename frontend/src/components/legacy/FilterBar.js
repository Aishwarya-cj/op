import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, Modal, StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';

const DEFAULT_PERIODS = [
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'this_quarter', label: 'This quarter' },
  { value: 'this_year', label: 'This year' },
];

export function FilterBar({ filters, options, onChange }) {
  const [picker, setPicker] = useState(null); // 'country' | 'subsidiary' | null
  const periods = options?.periods?.length ? options.periods : DEFAULT_PERIODS;
  const countries = options?.countries ?? [];

  const availableSubsidiaries = useMemo(() => {
    if (!options) return [];
    if (filters.country) {
      const selected = countries.find((c) => c.value === filters.country);
      return selected?.subsidiaries ?? [];
    }
    const seen = new Map();
    for (const item of options.subsidiaries ?? []) {
      const existing = seen.get(item.value);
      if (existing) existing.salespersons += item.salespersons;
      else seen.set(item.value, { value: item.value, label: item.label, salespersons: item.salespersons });
    }
    return [...seen.values()];
  }, [options, countries, filters.country]);

  function selectCountry(countryValue) {
    const nextCountry = countryValue || null;
    let nextSubsidiary = filters.subsidiary;
    if (nextCountry && nextSubsidiary) {
      const countryEntry = countries.find((c) => c.value === nextCountry);
      const stillValid = countryEntry?.subsidiaries?.some((s) => s.value === nextSubsidiary);
      if (!stillValid) nextSubsidiary = null;
    }
    onChange({ ...filters, country: nextCountry, subsidiary: nextSubsidiary });
    setPicker(null);
  }

  function selectSubsidiary(subsidiaryValue) {
    onChange({ ...filters, subsidiary: subsidiaryValue || null });
    setPicker(null);
  }

  const pickerItems = picker === 'country' ? countries : availableSubsidiaries;
  const pickerTitle = picker === 'country' ? 'Filter by country' : 'Filter by subsidiary';
  const allLabel = picker === 'country' ? 'All countries' : 'All subsidiaries';
  const currentValue = picker === 'country' ? filters.country : filters.subsidiary;

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.periodRow}
      >
        {periods.map((item) => {
          const selected = filters.period === item.value;
          return (
            <Pressable
              key={item.value}
              onPress={() => onChange({ ...filters, period: item.value })}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`Date range: ${item.label}`}
              style={({ pressed }) => [
                styles.chip,
                selected && styles.chipSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.dropdownRow}>
        <Pressable
          onPress={() => setPicker('country')}
          accessibilityRole="button"
          accessibilityLabel={`Country filter: ${filters.country || 'All countries'}`}
          style={({ pressed }) => [
            styles.dropdown,
            filters.country && styles.dropdownActive,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.dropdownLabel}>Country</Text>
          <Text style={[styles.dropdownValue, filters.country && styles.dropdownValueActive]} numberOfLines={1}>
            {filters.country || 'All countries'}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setPicker('subsidiary')}
          accessibilityRole="button"
          accessibilityLabel={`Subsidiary filter: ${filters.subsidiary || 'All subsidiaries'}`}
          style={({ pressed }) => [
            styles.dropdown,
            filters.subsidiary && styles.dropdownActive,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.dropdownLabel}>Subsidiary</Text>
          <Text style={[styles.dropdownValue, filters.subsidiary && styles.dropdownValueActive]} numberOfLines={1}>
            {filters.subsidiary || 'All subsidiaries'}
          </Text>
        </Pressable>
      </View>

      <Modal
        visible={picker !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPicker(null)}
      >
        <Pressable style={styles.backdrop} onPress={() => setPicker(null)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{pickerTitle}</Text>
              <Pressable onPress={() => setPicker(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close filter picker">
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.sheetList}>
              <Pressable
                onPress={() => (picker === 'country' ? selectCountry(null) : selectSubsidiary(null))}
                accessibilityRole="button"
                accessibilityState={{ selected: !currentValue }}
                style={[styles.optionRow, !currentValue && styles.optionRowSelected]}
              >
                <Text style={[styles.optionText, !currentValue && styles.optionTextSelected]}>{allLabel}</Text>
                {!currentValue && <Text style={styles.checkmark}>Selected</Text>}
              </Pressable>
              {pickerItems.map((item) => {
                const selected = currentValue === item.value;
                return (
                  <Pressable
                    key={item.value}
                    onPress={() => (picker === 'country' ? selectCountry(item.value) : selectSubsidiary(item.value))}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={[styles.optionRow, selected && styles.optionRowSelected]}
                  >
                    <View style={styles.optionLeft}>
                      <Text style={[styles.optionText, selected && styles.optionTextSelected]} numberOfLines={2}>
                        {item.label}
                      </Text>
                      <Text style={styles.optionMeta}>
                        {item.salespersons} {item.salespersons === 1 ? 'salesperson' : 'salespersons'}
                      </Text>
                    </View>
                    {selected && <Text style={styles.checkmark}>Selected</Text>}
                  </Pressable>
                );
              })}
              {pickerItems.length === 0 && (
                <Text style={styles.emptyOptions}>No options available for the current selection.</Text>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: SPACING.md },
  periodRow: { gap: SPACING.sm, paddingBottom: SPACING.sm },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipSelected: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  chipText: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary },
  chipTextSelected: { color: '#FFFFFF' },
  dropdownRow: { flexDirection: 'row', gap: SPACING.sm },
  dropdown: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    minHeight: 48,
    justifyContent: 'center',
  },
  dropdownActive: {
    borderColor: COLORS.accentBorder,
    backgroundColor: COLORS.accentSoft,
  },
  dropdownLabel: { fontSize: 11, fontWeight: '600', color: COLORS.textMuted },
  dropdownValue: { fontSize: 13, fontWeight: '600', color: COLORS.text, marginTop: 2 },
  dropdownValueActive: { color: COLORS.accentDark },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    maxHeight: '70%',
    paddingBottom: SPACING.xl,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  closeText: { fontSize: 14, fontWeight: '600', color: COLORS.accent },
  sheetList: { paddingHorizontal: SPACING.lg },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  optionRowSelected: { backgroundColor: COLORS.accentSoft, marginHorizontal: -SPACING.lg, paddingHorizontal: SPACING.lg },
  optionLeft: { flex: 1 },
  optionText: { fontSize: 15, color: COLORS.text, fontWeight: '500' },
  optionTextSelected: { color: COLORS.accentDark, fontWeight: '700' },
  optionMeta: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  checkmark: { fontSize: 12, fontWeight: '700', color: COLORS.accent },
  emptyOptions: { fontSize: 13, color: COLORS.textMuted, paddingVertical: SPACING.xl, textAlign: 'center' },
  pressed: { opacity: 0.72 },
});
