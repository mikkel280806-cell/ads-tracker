import React, { useState } from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpShopSummary,
} from "../types";
import { IconSearch } from "../icons";
import { BrandAvatar } from "./AdsView";

export function ShopsView({
  totalMatched,
  filters,
  shops,
  ctx,
}: {
  totalMatched: number;
  filters: {
    market?: string;
    query?: string;
    pixel?: string;
    shopify_app?: string;
    sort_by?: string;
  };
  shops: McpShopSummary[];
  ctx: AppActionsContext;
}) {
  const [query, setQuery] = useState(filters.query || "");
  const [market, setMarket] = useState(filters.market || "ALL");
  const [sortBy, setSortBy] = useState(filters.sort_by || "active_ads");
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const applyFilters = (overrides?: Partial<{ query: string; market: string; sort_by: string }>) => {
    const q = overrides?.query ?? query;
    const m = overrides?.market ?? market;
    const s = overrides?.sort_by ?? sortBy;
    void ctx.callTool(
      "list_shops",
      {
        query: q.trim() || undefined,
        market: m,
        sort_by: s,
        limit: 30,
      },
      { pushHistory: false }
    );
  };

  const toggleCompare = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCompareIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= 5
          ? prev
          : [...prev, id]
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="flk-between" style={{ flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>
            E-commerce Shops ({totalMatched})
          </div>
          <div className="flk-muted" style={{ fontSize: 12 }}>
            Klik på en shop for fuld analyse, eller markér 2–5 shops for at sammenligne.
          </div>
        </div>

        {compareIds.length >= 2 && (
          <button
            type="button"
            className="flk-btn flk-btn-primary"
            onClick={() => void ctx.callTool("compare_shops", { brands: compareIds })}
          >
            Sammenlign {compareIds.length} shops
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="flk-card-sub flk-filter-bar">
        <form
          className="flk-search-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            applyFilters();
          }}
        >
          <IconSearch size={13} />
          <input
            className="flk-input"
            placeholder="Søg shop, domæne eller kategori..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>

        <select
          className="flk-select"
          value={market}
          onChange={(e) => {
            setMarket(e.target.value);
            applyFilters({ market: e.target.value });
          }}
        >
          <option value="ALL">Alle markeder</option>
          <option value="DK">Danmark (DK)</option>
          <option value="US">US / Global</option>
        </select>

        <select
          className="flk-select"
          value={sortBy}
          onChange={(e) => {
            setSortBy(e.target.value);
            applyFilters({ sort_by: e.target.value });
          }}
        >
          <option value="active_ads">Flest Live Ads</option>
          <option value="monthly_visits">Højeste Trafik</option>
          <option value="revenue">Est. Omsætning</option>
          <option value="trustpilot">Trustpilot Score</option>
          <option value="name">Navn (A–Å)</option>
        </select>
      </div>

      {/* Shops Table */}
      <div className="flk-card" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table className="flk-shops-table">
            <thead>
              <tr>
                <th style={{ width: 32 }}></th>
                <th>Shop</th>
                <th>Marked</th>
                <th>Live Ads</th>
                <th>Besøg / md</th>
                <th>Est. Omsætning</th>
                <th>Trustpilot</th>
                <th>Tech</th>
              </tr>
            </thead>
            <tbody>
              {shops.map((shop) => {
                const selected = compareIds.includes(shop.id);
                return (
                  <tr
                    key={shop.id}
                    className="flk-shop-row"
                    onClick={() =>
                      void ctx.callTool("get_shop_intelligence", { brand: shop.id })
                    }
                  >
                    <td onClick={(e) => toggleCompare(shop.id, e)}>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => {}}
                        title="Vælg til sammenligning"
                      />
                    </td>
                    <td>
                      <div className="flk-row">
                        <BrandAvatar
                          name={shop.name}
                          logoUrl={shop.logo_url}
                          initials={shop.avatar_initials}
                          color={shop.avatar_color}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 12.5 }}>{shop.name}</div>
                          <div className="flk-muted flk-truncate" style={{ fontSize: 11, maxWidth: 180 }}>
                            {cleanHost(shop.website_url)} · {shop.category}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="flk-pill">{shop.market}</span>
                    </td>
                    <td style={{ fontWeight: 700 }}>
                      {shop.active_ads_count.toLocaleString("da-DK")}
                    </td>
                    <td>{fmtCompact(shop.monthly_visits)}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{shop.formatted_monthly_revenue}</div>
                      <div className="flk-muted" style={{ fontSize: 10.5 }}>
                        AOV {shop.estimated_aov_dkk}
                      </div>
                    </td>
                    <td>
                      {shop.trustpilot_score ? (
                        <span style={{ fontWeight: 600 }}>
                          ★ {shop.trustpilot_score.toFixed(1)}
                          {shop.trustpilot_reviews ? (
                            <span className="flk-muted" style={{ fontWeight: 400, fontSize: 11 }}>
                              {" "}
                              ({fmtCompact(shop.trustpilot_reviews)})
                            </span>
                          ) : null}
                        </span>
                      ) : (
                        <span className="flk-muted">—</span>
                      )}
                    </td>
                    <td>
                      <span className="flk-muted" style={{ fontSize: 11 }}>
                        {shop.pixels_count} px · {shop.shopify_apps_count} apps
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
