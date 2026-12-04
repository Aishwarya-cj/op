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

export function BackChevronIcon({ color = '#1F2937', size = 18 }) {
  const arm = size * 0.44;
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: arm,
          height: arm,
          borderLeftWidth: 2,
          borderBottomWidth: 2,
          borderColor: color,
          transform: [{ rotate: '45deg' }, { translateX: 2 }],
        }}
      />
    </View>
  );
}

export function BackArrowIcon({ color = '#1F2937', size = 16 }) {
  const head = size * 0.38;
  return (
    <View style={[styles.center, { width: size, height: size, flexDirection: 'row' }]}>
      <View
        style={{
          width: head,
          height: head,
          borderLeftWidth: 1.8,
          borderBottomWidth: 1.8,
          borderColor: color,
          transform: [{ rotate: '45deg' }, { translateX: 2 }],
        }}
      />
      <View
        style={{
          width: size * 0.62,
          height: 1.8,
          borderRadius: 1,
          backgroundColor: color,
          marginLeft: -head * 0.55,
        }}
      />
    </View>
  );
}

export function DownloadIcon({ color = '#D91632', size = 13 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      {/* Arrow shaft */}
      <View style={{ width: 1.7, height: size * 0.48, backgroundColor: color, marginBottom: -2.5 }} />
      {/* Arrow head */}
      <View
        style={{
          width: size * 0.38,
          height: size * 0.38,
          borderRightWidth: 1.7,
          borderBottomWidth: 1.7,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
          marginBottom: 1.5,
        }}
      />
      {/* Bottom tray */}
      <View
        style={{
          width: size * 0.78,
          height: 3.5,
          borderLeftWidth: 1.6,
          borderRightWidth: 1.6,
          borderBottomWidth: 1.6,
          borderBottomLeftRadius: 1.5,
          borderBottomRightRadius: 1.5,
          borderColor: color,
        }}
      />
    </View>
  );
}

export function TrashIcon({ color = '#D91632', size = 14 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      {/* Lid handle */}
      <View style={{ width: size * 0.34, height: 1.6, borderRadius: 1, backgroundColor: color, marginBottom: 0.8 }} />
      {/* Lid bar */}
      <View style={{ width: size * 0.82, height: 1.6, borderRadius: 1, backgroundColor: color, marginBottom: 1.2 }} />
      {/* Bin body */}
      <View
        style={{
          width: size * 0.66,
          height: size * 0.56,
          borderLeftWidth: 1.5,
          borderRightWidth: 1.5,
          borderBottomWidth: 1.5,
          borderBottomLeftRadius: 2,
          borderBottomRightRadius: 2,
          borderColor: color,
          flexDirection: 'row',
          justifyContent: 'space-evenly',
          alignItems: 'center',
          paddingVertical: 1.5,
        }}
      >
        <View style={{ width: 1.2, height: '75%', backgroundColor: color }} />
        <View style={{ width: 1.2, height: '75%', backgroundColor: color }} />
      </View>
    </View>
  );
}

export function BellIcon({ color = '#1F2937', size = 18, hasDot = false, dotColor = '#E31837' }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      {/* Top knob */}
      <View style={{ width: 3.5, height: 2.5, borderTopLeftRadius: 2, borderTopRightRadius: 2, backgroundColor: color, marginBottom: -0.5 }} />
      {/* Bell dome */}
      <View
        style={{
          width: size * 0.62,
          height: size * 0.56,
          borderTopLeftRadius: size * 0.31,
          borderTopRightRadius: size * 0.31,
          borderWidth: 1.7,
          borderBottomWidth: 0,
          borderColor: color,
        }}
      />
      {/* Bell brim */}
      <View style={{ width: size * 0.78, height: 1.8, borderRadius: 1, backgroundColor: color }} />
      {/* Clapper */}
      <View style={{ width: 4, height: 2.2, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: color, marginTop: 0.8 }} />
      {hasDot && (
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: 7,
            height: 7,
            borderRadius: 3.5,
            backgroundColor: dotColor,
            borderWidth: 1.2,
            borderColor: '#FFFFFF',
          }}
        />
      )}
    </View>
  );
}

export function SearchIcon({ color = '#9CA3AF', size = 16 }) {
  const r = size * 0.62;
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: r,
          height: r,
          borderRadius: r / 2,
          borderWidth: 1.7,
          borderColor: color,
          transform: [{ translateX: -1.5 }, { translateY: -1.5 }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: 2,
          right: 2,
          width: size * 0.34,
          height: 1.8,
          borderRadius: 1,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  );
}

export function MicIcon({ color = '#9CA3AF', size = 16 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.34,
          height: size * 0.52,
          borderRadius: size * 0.17,
          backgroundColor: color,
          marginBottom: -3,
        }}
      />
      <View
        style={{
          width: size * 0.58,
          height: size * 0.34,
          borderBottomLeftRadius: size * 0.3,
          borderBottomRightRadius: size * 0.3,
          borderLeftWidth: 1.6,
          borderRightWidth: 1.6,
          borderBottomWidth: 1.6,
          borderColor: color,
        }}
      />
      <View style={{ width: 1.6, height: 3, backgroundColor: color }} />
    </View>
  );
}

export function FilterLinesIcon({ color = '#9CA3AF', size = 16 }) {
  return (
    <View style={[styles.center, { width: size, height: size, gap: 3 }]}>
      <View style={{ width: size * 0.78, height: 1.6, borderRadius: 1, backgroundColor: color }} />
      <View style={{ width: size * 0.52, height: 1.6, borderRadius: 1, backgroundColor: color }} />
      <View style={{ width: size * 0.28, height: 1.6, borderRadius: 1, backgroundColor: color }} />
    </View>
  );
}

export function IdBadgeIcon({ color = '#D91632', size = 18 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.94,
          height: size * 0.76,
          borderRadius: 3.5,
          borderWidth: 1.6,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1.5,
        }}
      >
        <View style={{ width: 4.5, height: 4.5, borderRadius: 2.25, borderWidth: 1.3, borderColor: color }} />
        <View style={{ width: 8, height: 3.2, borderTopLeftRadius: 4, borderTopRightRadius: 4, borderWidth: 1.3, borderBottomWidth: 0, borderColor: color }} />
      </View>
    </View>
  );
}

export function LockIcon({ color = '#D91632', size = 18 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.48,
          height: size * 0.34,
          borderTopLeftRadius: size * 0.24,
          borderTopRightRadius: size * 0.24,
          borderWidth: 1.6,
          borderBottomWidth: 0,
          borderColor: color,
          marginBottom: -1,
        }}
      />
      <View
        style={{
          width: size * 0.78,
          height: size * 0.52,
          borderRadius: 3,
          borderWidth: 1.6,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 2.5, height: 3.5, borderRadius: 1.2, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function EyeIcon({ color = '#9CA3AF', size = 18, hidden = false }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.92,
          height: size * 0.54,
          borderRadius: size * 0.46,
          borderWidth: 1.6,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 4.5, height: 4.5, borderRadius: 2.25, borderWidth: 1.5, borderColor: color }} />
      </View>
      {hidden && (
        <View
          style={{
            position: 'absolute',
            width: size * 0.95,
            height: 1.6,
            backgroundColor: color,
            transform: [{ rotate: '-35deg' }],
          }}
        />
      )}
    </View>
  );
}

export function Cube3DIcon({ color = '#D91632', size = 17 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.72,
          height: size * 0.72,
          borderWidth: 1.6,
          borderColor: color,
          borderRadius: 2.5,
          transform: [{ rotate: '45deg' }, { scaleY: 0.78 }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: 1.5,
          height: size * 0.42,
          backgroundColor: color,
          bottom: 2,
        }}
      />
    </View>
  );
}

export function ArGogglesIcon({ color = '#FFFFFF', size = 18 }) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.94,
          height: size * 0.58,
          borderRadius: 4,
          borderWidth: 1.7,
          borderColor: color,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-evenly',
        }}
      >
        <View style={{ width: 4, height: 4, borderRadius: 2, borderWidth: 1.3, borderColor: color }} />
        <View style={{ width: 4, height: 4, borderRadius: 2, borderWidth: 1.3, borderColor: color }} />
      </View>
    </View>
  );
}

export function ExpandCornersIcon({ color = '#1F2937', size = 14 }) {
  const c = 4.8;
  return (
    <View style={{ width: size, height: size, position: 'relative' }}>
      <View style={{ position: 'absolute', top: 0, left: 0, width: c, height: c, borderTopWidth: 1.8, borderLeftWidth: 1.8, borderColor: color }} />
      <View style={{ position: 'absolute', top: 0, right: 0, width: c, height: c, borderTopWidth: 1.8, borderRightWidth: 1.8, borderColor: color }} />
      <View style={{ position: 'absolute', bottom: 0, left: 0, width: c, height: c, borderBottomWidth: 1.8, borderLeftWidth: 1.8, borderColor: color }} />
      <View style={{ position: 'absolute', bottom: 0, right: 0, width: c, height: c, borderBottomWidth: 1.8, borderRightWidth: 1.8, borderColor: color }} />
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
