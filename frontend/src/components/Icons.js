import React from 'react';
import { View, StyleSheet } from 'react-native';

// Bar chart icon used for Overview tab and "Usage analytics" header.
export function BarChartIcon({ color, size = 18 }) {
  return (
    <View style={[styles.barWrap, { width: size, height: size }]}>
      <View style={[styles.barCol, { height: '52%', borderColor: color }]} />
      <View style={[styles.barCol, { height: '88%', borderColor: color }]} />
      <View style={[styles.barCol, { height: '68%', borderColor: color }]} />
    </View>
  );
}

// Keep OverviewIcon alias for compatibility.
export const OverviewIcon = BarChartIcon;

// Globe icon used for Countries tab and "Countries" header.
export function GlobeIcon({ color, size = 18 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{
        width: size * 0.88,
        height: size * 0.88,
        borderRadius: size,
        borderWidth: 1.6,
        borderColor: color,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}>
        <View style={{
          position: 'absolute',
          width: size * 0.46,
          height: size * 0.88,
          borderRadius: size,
          borderWidth: 1.3,
          borderColor: color,
        }} />
        <View style={{ width: '100%', height: 1.3, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function HomeIcon({ color, size = 20 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{
        width: size * 0.56, height: size * 0.56,
        borderTopWidth: 1.8, borderLeftWidth: 1.8, borderColor: color,
        transform: [{ rotate: '45deg' }], marginBottom: -size * 0.24,
      }} />
      <View style={{
        width: size * 0.64, height: size * 0.44,
        borderLeftWidth: 1.8, borderRightWidth: 1.8, borderBottomWidth: 1.8,
        borderBottomLeftRadius: 2, borderBottomRightRadius: 2, borderColor: color,
      }} />
    </View>
  );
}

export function PeopleIcon({ color, size = 18 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{
        width: size * 0.42, height: size * 0.42, borderRadius: size,
        borderWidth: 1.6, borderColor: color, marginBottom: 1.5,
      }} />
      <View style={{
        width: size * 0.78, height: size * 0.34, borderTopLeftRadius: size, borderTopRightRadius: size,
        borderWidth: 1.6, borderBottomWidth: 0, borderColor: color,
      }} />
    </View>
  );
}

export function ProductsIcon({ color, size = 20 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{
        width: size * 0.78, height: size * 0.72, borderRadius: 3,
        borderWidth: 1.8, borderColor: color, justifyContent: 'center', alignItems: 'center',
      }}>
        <View style={{ width: '100%', height: 1.6, backgroundColor: color, marginBottom: 3 }} />
        <View style={{ width: '42%', height: 1.6, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function QuoteIcon({ color, size = 20 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{
        width: size * 0.7, height: size * 0.82, borderRadius: 2.5,
        borderWidth: 1.8, borderColor: color, justifyContent: 'space-evenly',
        paddingHorizontal: 3, paddingVertical: 2,
      }}>
        <View style={{ height: 1.6, backgroundColor: color, width: '100%' }} />
        <View style={{ height: 1.6, backgroundColor: color, width: '100%' }} />
        <View style={{ height: 1.6, backgroundColor: color, width: '65%' }} />
      </View>
    </View>
  );
}

export function MoreIcon({ color, size = 18 }) {
  return (
    <View style={[styles.lines, { width: size, height: size }]}>
      <View style={[styles.line, { backgroundColor: color, width: size * 0.78 }]} />
      <View style={[styles.line, { backgroundColor: color, width: size * 0.78 }]} />
      <View style={[styles.line, { backgroundColor: color, width: size * 0.58 }]} />
    </View>
  );
}

export function ClockAlertIcon({ color, size = 16 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{
        width: size * 0.9,
        height: size * 0.9,
        borderRadius: size,
        borderWidth: 1.5,
        borderColor: color,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
        <View style={{
          width: 1.5,
          height: size * 0.26,
          backgroundColor: color,
          marginBottom: 1,
        }} />
        <View style={{
          width: size * 0.22,
          height: 1.5,
          backgroundColor: color,
          marginLeft: size * 0.14,
        }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  barWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 1,
    paddingBottom: 1,
  },
  barCol: {
    width: '26%',
    borderWidth: 1.5,
    borderRadius: 1.5,
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  lines: { justifyContent: 'space-evenly', alignItems: 'flex-start', paddingVertical: 2 },
  line: { height: 1.8, borderRadius: 2 },
});
