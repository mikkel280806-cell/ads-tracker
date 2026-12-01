import React, { useState } from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpFolder,
  type McpShopDetail,
} from "../types";
import { IconExternal, IconSparkles } from "../icons";
import { AdCardItem, BrandAvatar } from "./AdsView";

type ShopTab = "overview" | "ads" | "products" | "funnels";

export function ShopDetailView({
  shop,
  folders = [],
  ctx,
}: {
  shop: McpShopDetail;
  folders?: McpFolder[];
  ctx: AppActionsContext;
}) {
  const [tab, setTab] = useState<ShopTab>("overview");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Hero Header */}
      <div className="flk-card">
        <div className="flk-between" style={{ flexWrap: "wrap", gap: 10 }}>
          <div className="flk-row" style={{ gap: 10 }}>
            <BrandAvatar
              name={shop.name}
              logoUrl={shop.logo_url}
              initials={shop.avatar_initials}
              color={shop.avatar_color}
            />
            <div>
              <div className="flk-row" style={{ gap: 6 }}>
                <span style={{ fontSize: 17, fontWeight: 700, letterSpacing: "-0.02em" }}>
                  {shop.name}
                </span>
                <span className="flk-pill">{shop.market}</span>
                {shop.is_shopify && <span className="flk-pill">Shopify</span>}
              </div>
              <div className="flk-muted" style={{ fontSize: 12 }}>
                {cleanHost(shop.website_url)} · {shop.category}
                {shop.shopify_theme ? ` · Theme: ${shop.shopify_theme}` : ""}
              </div>
            </div>
          </div>

          <div className="flk-row" style={{ flexWrap: "wrap" }}>
            <button
              type="button"
              className="flk-btn flk-btn-sm"
              onClick={() => void ctx.callTool("get_shop_hooks_and_funnels", { brand: shop.id })}
            >
              Hooks &amp; Funnels
            </button>
            {shop.website_url && (
              <button
                type="button"
                className="flk-btn flk-btn-sm"
                onClick={() => ctx.openLink(shop.website_url)}
              >
                <IconExternal size={12} />
                Shop
              </button>
            )}
            {shop.meta_ad_library_url && (
              <button
                type="button"
                className="flk-btn flk-btn-sm"
                onClick={() => ctx.openLink(shop.meta_ad_library_url!)}
              >
                <IconExternal size={12} />
                Meta Library
              </button>
            )}
            {ctx.canMessage && ctx.sendMessage && (
              <button
                type="button"
                className="flk-btn flk-btn-sm flk-btn-primary"
                onClick={() =>
                  void ctx.sendMessage!(
                    `Lav et konkret Creative Strategy Brief baseret på ${shop.name} (${shop.website_url}): deres vindende hooks, offer stack (${shop.offer_strategy.primary_stack}) og top 3 reklamer.`
                  )
                }
              >
                <IconSparkles size={12} />
                Lav brief i chatten
              </button>
            )}
          </div>
        </div>

        {/* Storefront Preview Banner */}
        {shop.storefront_image_url && (
          <div
            style={{
              marginTop: 10,
              borderRadius: 10,
              overflow: "hidden",
              border: "1px solid var(--flk-border)",
              maxHeight: 170,
            }}
          >
            <img
              src={shop.storefront_image_url}
              alt={`${shop.name} homepage`}
              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            />
          </div>
        )}
      </div>

      {/* 4 KPI Cards */}
      <div className="flk-kpi-grid">
        <div className="flk-card">
          <div className="flk-kpi-label">Live Meta Ads</div>
          <div className="flk-kpi-val">{shop.active_ads_count.toLocaleString("da-DK")}</div>
          <div className="flk-kpi-sub">{shop.media_mix.total_unique_ads} unikke i DB</div>
        </div>
        <div className="flk-card">
          <div className="flk-kpi-label">Månedlig Trafik</div>
          <div className="flk-kpi-val">{fmtCompact(shop.monthly_visits)}</div>
          <div className="flk-kpi-sub">
            {shop.tranco_rank ? `Tranco #${shop.tranco_rank.toLocaleString("da-DK")}` : shop.traffic_source || "Estimat"}
          </div>
        </div>
        <div className="flk-card">
          <div className="flk-kpi-label">Est. Omsætning / md</div>
          <div className="flk-kpi-val">{shop.revenue_estimate.formatted_revenue}</div>
          <div className="flk-kpi-sub">
            AOV {shop.revenue_estimate.formatted_aov} · CVR {shop.revenue_estimate.cvr_pct}%
          </div>
        </div>
        <div className="flk-card">
          <div className="flk-kpi-label">Trustpilot</div>
          <div className="flk-kpi-val">
            {shop.trustpilot ? `★ ${shop.trustpilot.score.toFixed(1)}` : "—"}
          </div>
          <div className="flk-kpi-sub">
            {shop.trustpilot?.reviews
              ? `${shop.trustpilot.reviews.toLocaleString("da-DK")} anmeldelser`
              : "Ikke fundet"}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flk-row" style={{ flexWrap: "wrap" }}>
        {(
          [
            ["overview", "Oversigt & Offers"],
            ["ads", `Top Ads (${shop.top_5_ads.length})`],
            ["products", `Produkter & Tech (${shop.top_products.length})`],
            ["funnels", `Skjulte Funnels (${shop.discovered_landing_pages.length})`],
          ] as Array<[ShopTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`flk-btn flk-btn-sm ${tab === id ? "flk-btn-primary" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="flk-btn flk-btn-sm"
          style={{ marginLeft: "auto" }}
          onClick={() => void ctx.callTool("search_ads", { brand: shop.id, limit: 16 })}
        >
          Se alle {shop.name} ads →
        </button>
      </div>

      {/* TAB 1: Overview & Offers */}
      {tab === "overview" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {shop.audience_summary && (
            <div className="flk-card">
              <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>
                Målgruppe (EU Transparency)
              </div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{shop.audience_summary.headline}</div>
              <div className="flk-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                Kvinder {shop.audience_summary.female_pct}% · Mænd {shop.audience_summary.male_pct}%
                {shop.audience_summary.core_age_span ? ` · Kernealder ${shop.audience_summary.core_age_span}` : ""}
              </div>
              {shop.audience_summary.top_countries.length > 0 && (
                <div className="flk-row" style={{ flexWrap: "wrap", marginTop: 8 }}>
                  {shop.audience_summary.top_countries.map((c) => (
                    <span key={c.code} className="flk-pill">
                      {c.flag} {c.name} {c.pct}%
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flk-card">
            <div className="flk-between" style={{ marginBottom: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 12.5 }}>Offer Strategy</span>
              <span className="flk-pill flk-pill-cobalt">{shop.offer_strategy.primary_stack}</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
              {shop.offer_strategy.levers.map((lever) => (
                <div key={lever.id} className="flk-card-sub">
                  <div className="flk-between">
                    <span style={{ fontWeight: 700, fontSize: 12 }}>{lever.label}</span>
                    <span className="flk-pill">{lever.ad_pct}% ads</span>
                  </div>
                  <div className="flk-muted" style={{ fontSize: 11, marginTop: 3 }}>
                    {lever.detail}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Top Ads */}
      {tab === "ads" && (
        <div className="flk-ads-grid">
          {shop.top_5_ads.map((ad) => (
            <AdCardItem key={ad.id} ad={ad} folders={folders} ctx={ctx} />
          ))}
        </div>
      )}

      {/* TAB 3: Products & Tech */}
      {tab === "products" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {shop.top_products.length > 0 && (
            <div className="flk-card">
              <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 8 }}>Bestsellers</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
                {shop.top_products.map((p, idx) => (
                  <div
                    key={p.id || idx}
                    className="flk-card-sub flk-shop-row"
                    onClick={() => p.url && ctx.openLink(p.url)}
                    style={{ padding: 8 }}
                  >
                    {p.image_url && (
                      <img
                        src={p.image_url}
                        alt={p.title}
                        style={{
                          width: "100%",
                          aspectRatio: "1/1",
                          objectFit: "cover",
                          borderRadius: 7,
                          marginBottom: 6,
                        }}
                      />
                    )}
                    <div className="flk-clamp-2" style={{ fontWeight: 600, fontSize: 11.5 }}>
                      {p.title}
                    </div>
                    <div className="flk-muted" style={{ fontSize: 11, marginTop: 2 }}>
                      {p.price ? `${p.price} ${p.currency || ""}` : "—"}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flk-card">
            <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
              Pixels ({shop.pixels.length}) &amp; Shopify Apps ({shop.shopify_apps.length})
            </div>
            <div className="flk-row" style={{ flexWrap: "wrap" }}>
              {shop.pixels.map((px) => (
                <span key={px} className="flk-pill flk-pill-cobalt">
                  {px}
                </span>
              ))}
              {shop.shopify_apps.map((app) => (
                <span key={app} className="flk-pill">
                  {app}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Funnels */}
      {tab === "funnels" && (
        <div className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {shop.discovered_landing_pages.length === 0 ? (
            <div className="flk-muted">Ingen skjulte Shopify sitemap-funnels fundet for denne shop.</div>
          ) : (
            shop.discovered_landing_pages.map((lp) => (
              <div key={lp.url} className="flk-card-sub flk-between" style={{ flexWrap: "wrap" }}>
                <div style={{ minWidth: 0 }}>
                  <div className="flk-row" style={{ gap: 6 }}>
                    <span className="flk-pill flk-pill-cobalt">{lp.kind}</span>
                    <span style={{ fontWeight: 600, fontSize: 12 }}>{lp.title || lp.path}</span>
                  </div>
                  <div className="flk-muted flk-truncate" style={{ fontSize: 11, maxWidth: 420 }}>
                    {lp.url}
                  </div>
                </div>
                <div className="flk-row">
                  <button
                    type="button"
                    className="flk-btn flk-btn-sm"
                    onClick={() => void ctx.callTool("audit_landing_page", { url: lp.url })}
                  >
                    Live Audit
                  </button>
                  <button
                    type="button"
                    className="flk-btn flk-btn-sm"
                    onClick={() => ctx.openLink(lp.url)}
                  >
                    <IconExternal size={12} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
