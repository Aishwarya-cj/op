// Bundled offline 2D product and accessory renders (transparent PNGs).
// Kept separate from catalogue.js so Node unit tests can import catalogue.js
// without needing a Metro asset loader.

export const PRODUCT_IMAGES = {
  cover: require('../../assets/products/bp-15c-full.png'),
  base: require('../../assets/products/base-tu11.png'),
  'BP-15C': require('../../assets/products/bp-15c-full.png'),
  'BP-51C': require('../../assets/products/bp-15c-full.png'),
  'BP-DE12': require('../../assets/products/tray-de12.png'),
  'BP-FN15': require('../../assets/products/finisher-fn15.png'),
  'BP-LC10': require('../../assets/products/lct-lc10.png'),
};

export function getProductImage(key) {
  return PRODUCT_IMAGES[key] ?? PRODUCT_IMAGES.cover;
}
