import React from "react";
import type { AppActionsContext, McpFolder } from "../types";
import { IconFlakeMark } from "../icons";

export function FoldersView({
  folders,
  ctx,
}: {
  folders: McpFolder[];
  ctx: AppActionsContext;
}) {
  if (folders.length === 0) {
    return (
      <div className="flk-caption" style={{ padding: "8px 2px" }}>
        Ingen mapper fundet.
      </div>
    );
  }

  return (
    <div className="flk-stack">
      <div className="flk-context-head">
        <IconFlakeMark size={13} />
        <span className="flk-context-title">Swipe-file folders</span>
        <span className="flk-context-sep">•</span>
        <span className="flk-context-meta">
          {folders.length} {folders.length === 1 ? "folder" : "folders"}
        </span>
      </div>

      <div className="flk-folders-grid">
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            className="flk-folder-card"
            onClick={() =>
              void ctx.callTool("get_folder_ads", { folder_id: f.id })
            }
          >
            <div className="flk-between" style={{ width: "100%" }}>
              <div className="flk-row" style={{ gap: 7, minWidth: 0 }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 999,
                    backgroundColor: f.accent_color || "#0027eb",
                    flexShrink: 0,
                  }}
                />
                <span
                  className="flk-truncate"
                  style={{ fontWeight: 600, fontSize: 12.5 }}
                >
                  {f.name}
                </span>
              </div>
              <span
                className="flk-muted"
                style={{
                  fontSize: 11,
                  flexShrink: 0,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {f.saved_ads_count ?? 0}
              </span>
            </div>

            {f.description && (
              <div className="flk-muted flk-truncate" style={{ fontSize: 11 }}>
                {f.description}
              </div>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
