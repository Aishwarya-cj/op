import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { formatDuration, formatNumber } from '../../utils/format';

const FEATURE_COLORS = {
  view_3d: COLORS.barView3d,
  configuration: COLORS.barConfig,
  hotspot: COLORS.barHotspot,
  ar: COLORS.barAr,
};

export function UsageTrendChart({ points = [], granularity, availableGranularities = [], onGranularityChange }) {
  const [metric, setMetric] = useState('foreground_ms'); // 'foreground_ms' | 'sessions' | 'pdf_exports'
  const [selectedIndex, setSelectedIndex] = useState(null);

  useEffect(() => {
    setSelectedIndex(null);
  }, [points, metric, granularity]);

  const values = points.map((p) => p[metric] ?? 0);
  const maxVal = values.reduce((m, v) => (v > m ? v : m), 0);
  const hasAny = maxVal > 0;
  const labelStride = points.length <= 7 ? 1 : points.length <= 14 ? 2 : Math.ceil(points.length / 6);
  const selected = selectedIndex !== null ? points[selectedIndex] : null;

  const formatMetric = (val) => (metric === 'foreground_ms' ? formatDuration(val) : formatNumber(val));
  const metricLabel = metric === 'foreground_ms' ? 'Foreground usage'
    : metric === 'sessions' ? 'Sessions' : 'PDF exports';

  return (
    <View>
      <View style={styles.controlsRow}>
        <View style={styles.segment}>
          {[
            { key: 'foreground_ms', label: 'Usage' },
            { key: 'sessions', label: 'Sessions' },
            { key: 'pdf_exports', label: 'PDFs' },
          ].map((item) => {
            const active = metric === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => setMetric(item.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.segmentBtn, active && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {availableGranularities.length > 1 && (
          <View style={styles.segment}>
            {availableGranularities.map((g) => {
              const active = granularity === g;
              return (
                <Pressable
                  key={g}
                  onPress={() => onGranularityChange?.(g)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                >
                  <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                    {g.charAt(0).toUpperCase() + g.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {selected ? (
        <View style={styles.selectionBar}>
          <Text style={styles.selectionTitle}>{selected.label}</Text>
          <Text style={styles.selectionValue}>
            {formatDuration(selected.foreground_ms)} · {formatNumber(selected.sessions)} sessions · {formatNumber(selected.pdf_exports)} PDFs
          </Text>
        </View>
      ) : (
        <Text style={styles.hintText}>
          {hasAny ? `Peak ${metricLabel.toLowerCase()}: ${formatMetric(maxVal)}. Tap a bar for details.` : `No ${metricLabel.toLowerCase()} recorded in this period.`}
        </Text>
      )}

      <View style={styles.chartArea}>
        <View style={styles.yAxis}>
          <Text style={styles.axisText}>{hasAny ? formatMetric(maxVal) : '0'}</Text>
          <Text style={styles.axisText}>{hasAny ? formatMetric(Math.round(maxVal / 2)) : ''}</Text>
          <Text style={styles.axisText}>0</Text>
        </View>
        <View style={styles.barsWrap}>
          {points.map((point, index) => {
            const val = point[metric] ?? 0;
            const heightPct = hasAny && val > 0 ? Math.max(4, Math.round((val / maxVal) * 100)) : 0;
            const isSelected = selectedIndex === index;
            const showLabel = index === 0 || index === points.length - 1 || index % labelStride === 0;
            return (
              <Pressable
                key={point.key}
                onPress={() => setSelectedIndex(isSelected ? null : index)}
                accessibilityRole="button"
                accessibilityLabel={`${point.label}: ${formatMetric(val)}`}
                style={styles.barColumn}
              >
                <View style={styles.barTrackVertical}>
                  {heightPct > 0 && (
                    <View
                      style={[
                        styles.barFillVertical,
                        { height: `${heightPct}%` },
                        isSelected && styles.barFillSelected,
                      ]}
                    />
                  )}
                </View>
                <Text style={styles.xLabel} numberOfLines={1}>
                  {showLabel ? point.label : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export function FeatureBarChart({ features = [] }) {
  const maxDuration = features.reduce((m, f) => (f.duration_ms > m ? f.duration_ms : m), 0);
  const maxOpens = features.reduce((m, f) => (f.opens > m ? f.opens : m), 0);
  const hasAny = maxDuration > 0 || maxOpens > 0;

  if (!hasAny) {
    return <Text style={styles.emptyText}>No synced feature usage recorded for this period.</Text>;
  }

  return (
    <View style={styles.featureList}>
      {features.map((item) => {
        const ratio = maxDuration > 0
          ? (item.duration_ms / maxDuration)
          : maxOpens > 0 ? (item.opens / maxOpens) : 0;
        const widthPct = ratio > 0 ? Math.max(3, Math.round(ratio * 100)) : 0;
        const barColor = FEATURE_COLORS[item.key] ?? COLORS.accent;
        return (
          <View
            key={item.key}
            style={styles.featureRow}
            accessible
            accessibilityLabel={`${item.label}: ${formatDuration(item.duration_ms)}, ${formatNumber(item.opens)} opens`}
          >
            <View style={styles.featureMeta}>
              <View style={styles.featureTitleRow}>
                <View style={[styles.legendDot, { backgroundColor: barColor }]} />
                <Text style={styles.featureName}>{item.label}</Text>
              </View>
              <Text style={styles.featureStats}>
                {formatDuration(item.duration_ms)} · {formatNumber(item.opens)} {item.opens === 1 ? 'open' : 'opens'}
              </Text>
            </View>
            <View style={styles.hTrack}>
              {widthPct > 0 && <View style={[styles.hFill, { width: `${widthPct}%`, backgroundColor: barColor }]} />}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.sm,
    padding: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segmentBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surface,
  },
  segmentText: { fontSize: 12, fontWeight: '600', color: COLORS.textMuted },
  segmentTextActive: { color: COLORS.text },
  hintText: { fontSize: 12, color: COLORS.textMuted, marginBottom: SPACING.sm },
  selectionBar: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accentBorder,
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: SPACING.sm,
  },
  selectionTitle: { fontSize: 12, fontWeight: '700', color: COLORS.accentDark },
  selectionValue: { fontSize: 12, color: COLORS.text, marginTop: 1 },
  chartArea: { flexDirection: 'row', alignItems: 'stretch', height: 154 },
  yAxis: {
    width: 44,
    justifyContent: 'space-between',
    paddingBottom: 22,
    paddingRight: 6,
    alignItems: 'flex-end',
  },
  axisText: { fontSize: 10, color: COLORS.textMuted },
  barsWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 2,
  },
  barColumn: { flex: 1, alignItems: 'center' },
  barTrackVertical: {
    flex: 1,
    width: '100%',
    maxWidth: 24,
    backgroundColor: COLORS.barTrack,
    borderRadius: 4,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFillVertical: {
    width: '100%',
    backgroundColor: COLORS.accent,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  barFillSelected: { backgroundColor: COLORS.text },
  xLabel: { fontSize: 9, color: COLORS.textMuted, marginTop: 5, height: 16 },
  featureList: { gap: SPACING.md },
  featureRow: { gap: 6 },
  featureMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: SPACING.sm },
  featureTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 99 },
  featureName: { fontSize: 14, fontWeight: '600', color: COLORS.text },
  featureStats: { fontSize: 12, color: COLORS.textSecondary, fontWeight: '500' },
  hTrack: { height: 10, backgroundColor: COLORS.barTrack, borderRadius: RADIUS.pill, overflow: 'hidden' },
  hFill: { height: '100%', borderRadius: RADIUS.pill },
  emptyText: { fontSize: 13, color: COLORS.textMuted, paddingVertical: SPACING.sm },
});
