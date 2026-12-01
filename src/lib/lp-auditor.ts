import { decodeEntities, extractMeta, fetchHtmlSmart } from "@/lib/shop-scraper";
import { classifyFunnelType, type LiveLandingPageAudit } from "@/lib/ad-analyzer";

export type AuditLandingPageResult =
  | { ok: true; audit: LiveLandingPageAudit }
  | { ok: false; message: string; status?: number };

/**
 * Live Landing Page Inspector (Trendtrack-style).
 * Uses direct HTTP fetch first (0 credits) and automatically falls back
 * to Firecrawl API (rawHtml) when a landing page returns Cloudflare 403/503.
 */
export async function auditLandingPage(rawUrlInput: string): Promise<AuditLandingPageResult> {
  const rawUrl = (rawUrlInput || "").trim();

  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return {
      ok: false,
      message: "Ingen gyldig landing page URL på denne annonce.",
      status: 400,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      message: "Ingen gyldig landing page URL på denne annonce.",
      status: 400,
    };
  }

  if (
    /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\])/i.test(
      parsedUrl.hostname
    )
  ) {
    return {
      ok: false,
      message: "Ugyldig destination.",
      status: 400,
    };
  }

  const fetched = await fetchHtmlSmart(rawUrl, 8500);
  const responseMs = fetched.responseMs;

  if (!fetched.ok) {
    return {
      ok: false,
      message: process.env.FIRECRAWL_API_KEY
        ? `Landing page kunne ikke hentes (HTTP ${fetched.status || "timeout"}).`
        : `Landing page blokerede direkte kald (HTTP ${fetched.status || "timeout"}). Tilføj gratis FIRECRAWL_API_KEY i Vercel for automatisk bypass.`,
    };
  }

  const html = fetched.html;
  const finalUrl = fetched.url || rawUrl;
  const finalPath = (() => {
    try {
      return new URL(finalUrl).pathname;
    } catch {
      return "/";
    }
  })();

  const titleRaw =
    extractMeta(html, "og:title") ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
    "";
  const title = decodeEntities(
    titleRaw.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
  );

  const h1Raw = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "";
  const h1 = decodeEntities(
    h1Raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
  ).slice(0, 160);

  const description = (
    extractMeta(html, "og:description") ||
    extractMeta(html, "description") ||
    ""
  ).slice(0, 220);

  let price =
    extractMeta(html, "product:price:amount") ||
    extractMeta(html, "og:price:amount") ||
    "";
  let currency =
    extractMeta(html, "product:price:currency") ||
    extractMeta(html, "og:price:currency") ||
    "";

  if (!price) {
    const ldPrice = html.match(/"price"\s*:\s*"?(\d+(?:[.,]\d{1,2})?)"?/i);
    const ldCurr = html.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/i);
    if (ldPrice?.[1] && Number(ldPrice[1].replace(",", ".")) > 0) {
      price = ldPrice[1];
      if (ldCurr?.[1]) currency = ldCurr[1];
    }
  }
  if (price && !(Number(price.replace(",", ".")) > 0)) {
    price = "";
    currency = "";
  }

  const lower = html.toLowerCase();
  const conversionSignals: string[] = [];
  const checks: [string, RegExp][] = [
    ["Trustpilot", /trustpilot/i],
    ["Kundeanmeldelser", /judge\.me|loox|yotpo|okendo|junip|stamped|reviews\.io|lipscore/i],
    ["Fri fragt", /gratis fragt|fri fragt|free shipping|free delivery/i],
    [
      "Tilfredshedsgaranti",
      /tilfredshedsgaranti|money[\s-]?back|day guarantee|dages retur|dages prøve/i,
    ],
    ["Bundle / Mængderabat", /bundle|buy \d|køb \d|save \d+%|spar \d+%|quantity break/i],
    ["Subscription / Abonnement", /subscribe\s*(&|and)\s*save|recharge|skio|abonnement/i],
    ["Klarna / Anyday / Shop Pay", /klarna|anyday|shop pay|apple pay|mobilepay/i],
    ["Urgency / Countdown", /countdown|limited stock|få på lager|only \d+ left|selling fast/i],
    ["e-mærket", /emaerket|e-mærket/i],
  ];

  for (const [label, re] of checks) {
    if (re.test(lower)) conversionSignals.push(label);
  }

  const audit: LiveLandingPageAudit = {
    url: rawUrl,
    finalUrl,
    httpStatus: fetched.status || 200,
    responseMs,
    title: title || undefined,
    h1: h1 && h1 !== title ? h1 : undefined,
    description: description || undefined,
    price: price || undefined,
    currency: currency || undefined,
    funnelType: classifyFunnelType(finalUrl, finalPath),
    conversionSignals: conversionSignals.slice(0, 8),
  };

  return { ok: true, audit };
}
