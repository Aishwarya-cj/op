// Local product catalogue adapter separated from UI components.
// Connects the BP-15C printer series to its four GLB models in backend/models/.
// Preserves legacy ID 'BP-51C' so existing quotes, recent history, and backend
// analytics continue resolving cleanly without modifying historical records.

export const CATALOGUE_PRODUCTS = [
  {
    id: 'BP-15C',
    modelNumber: 'BP-15C',
    name: 'Sharp BP-15C',
    category: 'Multifunction Printer',
    series: 'BP-15C',
    legacyIds: ['BP-51C'],
    image: null,
    summary: 'Configurable Sharp BP-15C multifunction printer series. Inspect in 3D, download all four models for offline use, configure optional accessories, and place in Android AR.',
    specifications: [
      { label: 'Series', value: 'BP-15C' },
      { label: 'Base model', value: 'TU11 (Base-Model-TU11.glb)' },
      { label: 'Configurable options', value: '6 optional accessories (quantity fixed to 1 each)' },
    ],
    // Authoritative 4-file mapping for the BP-15C series.
    modelFiles: [
      {
        key: 'base',
        role: 'base',
        accessoryId: null,
        label: 'Base printer (TU11)',
        filename: 'Base-Model-TU11.glb',
      },
      {
        key: 'BP-DE12',
        role: 'accessory',
        accessoryId: 'BP-DE12',
        label: 'Paper drawer (BP-DE12)',
        filename: 'TRAY-DE12.glb',
      },
      {
        key: 'BP-FN15',
        role: 'accessory',
        accessoryId: 'BP-FN15',
        label: 'Finisher (BP-FN15)',
        filename: 'Finisher-FN15.glb',
      },
      {
        key: 'BP-LC10',
        role: 'accessory',
        accessoryId: 'BP-LC10',
        label: 'Large-capacity tray (BP-LC10)',
        filename: 'Large-Capacitor-LC10.glb',
      },
      {
        key: 'BP-TR12',
        role: 'accessory',
        accessoryId: 'BP-TR12',
        label: 'Exit tray (BP-TR12)',
        filename: 'BP-TR12.glb',
      },
      {
        key: 'BP-TR12-1',
        role: 'accessory',
        accessoryId: 'BP-TR12-1',
        label: 'Compact exit tray (BP-TR12-1)',
        filename: 'BP-TR12 1.glb',
      },
      {
        key: 'BP-UT10',
        role: 'accessory',
        accessoryId: 'BP-UT10',
        label: 'Utility table (BP-UT10)',
        filename: 'BP-UT10.glb',
      },
    ],
    accessories: [
      {
        id: 'BP-DE12',
        name: 'Paper drawer',
        code: 'BP-DE12',
        category: 'Paper Drawer',
        modelFilename: 'TRAY-DE12.glb',
        description: 'Optional paper drawer module (quantity fixed to 1).',
      },
      {
        id: 'BP-FN15',
        name: 'Finisher',
        code: 'BP-FN15',
        category: 'Finisher',
        modelFilename: 'Finisher-FN15.glb',
        description: 'Optional finishing unit (quantity fixed to 1).',
      },
      {
        id: 'BP-LC10',
        name: 'Large-capacity tray',
        code: 'BP-LC10',
        category: 'Large Capacity',
        modelFilename: 'Large-Capacitor-LC10.glb',
        description: 'Optional large-capacity paper tray (quantity fixed to 1).',
      },
      {
        id: 'BP-TR12',
        name: 'Exit tray',
        code: 'BP-TR12',
        category: 'Exit Tray',
        modelFilename: 'BP-TR12.glb',
        description: 'Optional right-side exit tray (quantity fixed to 1).',
      },
      {
        id: 'BP-TR12-1',
        name: 'Compact exit tray',
        code: 'BP-TR12-1',
        category: 'Exit Tray',
        modelFilename: 'BP-TR12 1.glb',
        description: 'Optional compact right-side exit tray (quantity fixed to 1).',
      },
      {
        id: 'BP-UT10',
        name: 'Utility table',
        code: 'BP-UT10',
        category: 'Utility Table',
        modelFilename: 'BP-UT10.glb',
        description: 'Optional side utility table (quantity fixed to 1).',
      },
    ],
    hotspots: [
      { id: 'control-panel', name: 'Control panel', mediaAvailable: false },
      { id: 'paper-output', name: 'Paper output', mediaAvailable: false },
    ],
    capabilities: {
      model3d: {
        available: true,
        reason: null,
      },
      hotspots: {
        available: false,
        reason: 'Hotspot media assets are not bundled in this build.',
      },
      nativeAr: {
        available: true,
        reason: null,
      },
      pricing: {
        available: false,
      },
    },
  },
];

export const CATALOGUE_CATEGORIES = [
  'All',
  ...Array.from(new Set(CATALOGUE_PRODUCTS.map((p) => p.category).filter(Boolean))),
];

export function getProductById(productId) {
  return CATALOGUE_PRODUCTS.find(
    (p) => p.id === productId || p.legacyIds?.includes(productId)
  ) ?? null;
}

export function searchProducts({ query = '', category = 'All' } = {}) {
  const q = query.trim().toLowerCase();
  return CATALOGUE_PRODUCTS.filter((product) => {
    if (category && category !== 'All' && product.category !== category) return false;
    if (!q) return true;
    return (
      product.name.toLowerCase().includes(q)
      || product.modelNumber.toLowerCase().includes(q)
      || product.id.toLowerCase().includes(q)
      || (product.legacyIds ?? []).some((id) => id.toLowerCase().includes(q))
      || (product.category ?? '').toLowerCase().includes(q)
      || (product.series ?? '').toLowerCase().includes(q)
    );
  });
}
