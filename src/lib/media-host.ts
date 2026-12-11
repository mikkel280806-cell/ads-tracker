/**
 * Public R2 media host. Media used to be served from the bucket's r2.dev
 * address, which is rate limited and not cached at Cloudflare's edge. The
 * custom domain serves the same bucket through Cloudflare's cache.
 */
export const MEDIA_ORIGIN = "https://media.tryflake.com";

export const LEGACY_R2_ORIGIN = "https://pub-8b228ac67af14c78815ab11abdf17d3f.r2.dev";

/** Rewrites stored r2.dev links in a serialized JSON body to the media domain. */
export function rewriteLegacyMediaHost(text: string): string {
  return text.includes(LEGACY_R2_ORIGIN)
    ? text.split(`${LEGACY_R2_ORIGIN}/`).join(`${MEDIA_ORIGIN}/`)
    : text;
}
