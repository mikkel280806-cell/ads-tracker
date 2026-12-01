import React from "react";
import type { AppActionsContext, McpFolder } from "../types";

export function FoldersView({
  folders,
  ctx,
}: {
  folders: McpFolder[];
  ctx: AppActionsContext;
}) {
  if (folders.length === 0) {
    return (
      <div className="flk-caption" style={{ padding: "12px 2px" }}>
        Ingen mapper fundet.
      </div>
    );
  }

  return (
    <div className="flk-shops-grid">
      {folders.map((f) => (
        <button
          key={f.id}
          type="button"
          className="flk-shop-card"
          onClick={() =>
            void ctx.callTool("get_folder_ads", { folder_id: f.id })
          }
        >
          <div className="flk-between" style={{ width: "100%" }}>
            <div className="flk-row" style={{ gap: 8, minWidth: 0 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  backgroundColor: f.accent_color || "#0027eb",
                  flexShrink: 0,
                }}
              />
              <span
                className="flk-truncate"
                style={{ fontWeight: 600, fontSize: 13 }}
              >
                {f.name}
              </span>
            </div>
            <span className="flk-muted" style={{ fontSize: 11.5, flexShrink: 0 }}>
              {f.saved_ads_count ?? 0} ads
            </span>
          </div>

          {f.description && (
            <div className="flk-muted flk-clamp-2" style={{ fontSize: 11.5 }}>
              {f.description}
            </div>
          )}
        </button>
      ))}
    </div>
  );
}
