"use client";

import ReactDOM from "react-dom";

/**
 * Opens the connection to the video/image host during page load, so the first
 * Shorts video doesn't pay DNS + TLS setup.
 */
export function PreloadResources({ mediaOrigin }: { mediaOrigin: string | null }) {
  if (mediaOrigin) {
    ReactDOM.preconnect(mediaOrigin);
    ReactDOM.prefetchDNS(mediaOrigin);
  }
  return null;
}
