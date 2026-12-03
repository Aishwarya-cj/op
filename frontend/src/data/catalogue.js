// Local product catalogue adapter separated from UI components.
// Only authoritative product/accessory/hotspot identifiers present in this
// repository are listed here. No technical specifications, prices, images,
// compatibility rules, or duplicate products are fabricated.

export const CATALOGUE_PRODUCTS = [
  {
    id: 'BP-51C',
    modelNumber: 'BP-51C',
    name: 'Sharp BP-51C',
    category: 'Multifunction Printer',
    series: 'BP Series',
    image: null, // No product image asset is bundled in this repository yet.
    summary: 'Configurable Sharp BP Series office multifunction system. Select optional accessories below to prepare a configuration summary.',
    specifications: [
      { label: 'Model', value: 'BP-51C' },
      { label: 'Series', value: 'BP Series' },
      { label: 'Configurable options', value: '3 optional accessories (quantity fixed to 1 each)' },
    ],
    // Existing project accessories only; no extra/normal paper trays reintroduced.
    accessories: [
      {
        id: 'BP-DE12',
        name: 'Paper drawer',
        code: 'BP-DE12',
        description: 'Optional paper drawer module (quantity fixed to 1).',
      },
      {
        id: 'BP-FN15',
        name: 'Finisher',
        code: 'BP-FN15',
        description: 'Optional finishing unit (quantity fixed to 1).',
      },
      {
        id: 'BP-LC10',
        name: 'Large-capacity tray',
        code: 'BP-LC10',
        description: 'Optional large-capacity paper tray (quantity fixed to 1).',
      },
    ],
    hotspots: [
      { id: 'control-panel', name: 'Control panel', mediaAvailable: false },
      { id: 'paper-output', name: 'Paper output', mediaAvailable: false },
    ],
    capabilities: {
      model3d: {
        available: false,
        reason: 'No 3D GLB model asset or 3D viewer runtime is bundled in this repository yet.',
      },
      hotspots: {
        available: false,
        reason: 'Hotspot media assets and 3D viewer integration are not bundled in this repository yet.',
      },
      nativeAr: {
        available: false,
        reason: 'The native sharp-ar Android module (SceneView/ARCore) and local GLB model files are not present in this repository.',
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
  return CATALOGUE_PRODUCTS.find((p) => p.id === productId) ?? null;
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
      || (product.category ?? '').toLowerCase().includes(q)
      || (product.series ?? '').toLowerCase().includes(q)
    );
  });
}
