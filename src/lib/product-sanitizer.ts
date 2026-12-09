import type { Brand, ProductPreview } from "./types";

/**
 * Some stores (e.g. Javvy behind a bot wall) were scraped from their homepage
 * instead of the Shopify catalog, so their "products" are hero banners: every
 * entry shares one banner image and links carry campaign UTM params. Drop
 * those so the shop shows its real products or a clean empty state instead.
 */
function imageKey(url?: string): string {
  if (!url) return "";
  // Ignore CDN resize params so the same banner at different widths matches
  return url
    .replace(/\/cdn-cgi\/image\/[^/]+\//, "/")
    .replace(/[?#].*$/, "")
    .replace(/_\d+x\d*(\.\w+)$/, "$1")
    .toLowerCase();
}

/**
 * Only acts on lists that look like a homepage scrape: at least 3 entries,
 * half or more sharing one image AND half or more carrying campaign UTM
 * links. Normal catalogs (variants sharing a photo, non-Shopify links) are
 * left untouched.
 */
export function sanitizeProducts(list?: ProductPreview[]): ProductPreview[] | undefined {
  if (!Array.isArray(list) || list.length < 3) return list;
  const counts = new Map<string, number>();
  for (const p of list) {
    const key = imageKey(p.image_url);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  const maxShared = Math.max(0, ...counts.values());
  const utmCount = list.filter((p) => /[?&]utm_/i.test(p.url || "")).length;
  const looksLikeBanners = maxShared / list.length >= 0.5 && utmCount / list.length >= 0.5;
  if (!looksLikeBanners) return list;
  const shared = new Set([...counts].filter(([, n]) => n > 1).map(([k]) => k));
  return list.filter(
    (p) => !/[?&]utm_/i.test(p.url || "") && !shared.has(imageKey(p.image_url))
  );
}

export function sanitizeBrandProducts<T extends Brand>(brand: T): T {
  if (!brand) return brand;
  const top = sanitizeProducts(brand.top_products);
  const latest = sanitizeProducts(brand.latest_products);
  if (top === brand.top_products && latest === brand.latest_products) return brand;
  const removed =
    (brand.top_products?.length || 0) - (top?.length || 0) > 0 ||
    (brand.latest_products?.length || 0) - (latest?.length || 0) > 0;
  if (!removed) return brand;
  const realCount = Math.max(top?.length || 0, latest?.length || 0);
  return {
    ...brand,
    top_products: top,
    latest_products: latest,
    // The old count was the number of banners, not catalog products
    products_count: realCount,
  };
}
