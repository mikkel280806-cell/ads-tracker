import React from "react";
import {
  cleanHost,
  fmtCompact,
  type AppActionsContext,
  type McpShopSummary,
} from "../types";
import { BrandAvatar } from "./AdsView";

export function ShopsView({
  totalMatched,
  shops,
  ctx,
}: {
  totalMatched: number;
  filters?: {
    market?: string;
    query?: string;
    pixel?: string;
    shopify_app?: string;
    sort_by?: string;
  };
  shops: McpShopSummary[];
  ctx: AppActionsContext;
}) {
  if (shops.length === 0) {
    return (
      <div className="flk-caption" style={{ padding: "12px 2px" }}>
        Ingen shops fundet.
      </div>
    );
  }

  return (
    <div className="flk-stack">
      {totalMatched > shops.length && (
        <div className="flk-caption">
          {shops.length} af {totalMatched.toLocaleString("da-DK")} shops
        </div>
      )}

      <div className="flk-shops-grid">
        {shops.map((shop) => {
          const rev =
            shop.formatted_monthly_revenue && shop.formatted_monthly_revenue !== "—"
              ? shop.formatted_monthly_revenue.includes("/md")
                ? shop.formatted_monthly_revenue
                : `${shop.formatted_monthly_revenue}/md`
              : null;

          const thirdMetric = shop.trustpilot_score
            ? `★ ${shop.trustpilot_score.toFixed(1)}`
            : shop.monthly_visits > 0
              ? `${fmtCompact(shop.monthly_visits)} besøg`
              : null;

          const metrics = [
            `${shop.active_ads_count.toLocaleString("da-DK")} ads`,
            rev,
            thirdMetric,
          ].filter(Boolean);

          return (
            <button
              key={shop.id}
              type="button"
              className="flk-shop-card"
              onClick={() =>
                void ctx.callTool("get_shop_intelligence", { brand: shop.id })
              }
            >
              <div className="flk-row" style={{ gap: 9, minWidth: 0 }}>
                <BrandAvatar
                  name={shop.name}
                  logoUrl={shop.logo_url}
                  initials={shop.avatar_initials}
                  color={shop.avatar_color}
                />
                <div style={{ minWidth: 0 }}>
                  <div
                    className="flk-truncate"
                    style={{ fontWeight: 600, fontSize: 13 }}
                  >
                    {shop.name}
                  </div>
                  <div
                    className="flk-muted flk-truncate"
                    style={{ fontSize: 11 }}
                  >
                    {cleanHost(shop.website_url)}
                  </div>
                </div>
              </div>

              <div
                className="flk-muted flk-truncate"
                style={{ fontSize: 11.5, fontWeight: 500 }}
              >
                {metrics.join(" · ")}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
