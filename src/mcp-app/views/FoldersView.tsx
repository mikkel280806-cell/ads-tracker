import React, { useState } from "react";
import type { AppActionsContext, McpFolder } from "../types";

export function FoldersView({
  folders,
  ctx,
}: {
  folders: McpFolder[];
  ctx: AppActionsContext;
}) {
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>(
    {}
  );

  if (folders.length === 0) {
    return (
      <div className="flk-caption" style={{ padding: "8px 2px" }}>
        Ingen mapper fundet.
      </div>
    );
  }

  const folderIds = new Set(folders.map((f) => f.id));
  const childrenByParent = new Map<string, McpFolder[]>();
  const rootFolders: McpFolder[] = [];

  for (const f of folders) {
    const pid = (f.parent_id || "").trim();
    if (pid && folderIds.has(pid) && pid !== f.id) {
      const list = childrenByParent.get(pid) || [];
      list.push(f);
      childrenByParent.set(pid, list);
    } else {
      rootFolders.push(f);
    }
  }

  // Collect all nested descendants (flattened order from API) for a parent card
  const getSubtreeChildren = (parentId: string): Array<{ folder: McpFolder; level: number }> => {
    const out: Array<{ folder: McpFolder; level: number }> = [];
    const visit = (pid: string, level: number) => {
      for (const child of childrenByParent.get(pid) || []) {
        out.push({ folder: child, level });
        visit(child.id, level + 1);
      }
    };
    visit(parentId, 0);
    return out;
  };

  return (
    <div className="flk-folders-grid">
      {rootFolders.map((f) => {
        const thumbs = (f.preview_ads || [])
          .filter((p) => p.thumbnail_url && !failedThumbIds[`${f.id}:${p.id}`])
          .slice(0, 3);
        const subtree = getSubtreeChildren(f.id);
        const adCount = f.total_ads_count ?? f.saved_ads_count ?? 0;

        return (
          <div
            key={f.id}
            className="flk-card flk-card-interactive flk-folder-card"
          >
            <button
              type="button"
              className="flk-folder-card-main"
              onClick={() =>
                void ctx.callTool("get_folder_ads", { folder_id: f.id })
              }
            >
              <div className="flk-between" style={{ width: "100%" }}>
                <div className="flk-row" style={{ gap: 7, minWidth: 0 }}>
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
                    style={{
                      fontWeight: 650,
                      fontSize: 13,
                      color: "var(--flk-text)",
                    }}
                  >
                    {f.name}
                  </span>
                </div>
                <span className="flk-pill">
                  {adCount.toLocaleString("da-DK")} ads
                </span>
              </div>

              {thumbs.length > 0 && (
                <div className="flk-folder-thumbs" style={{ width: "100%" }}>
                  {thumbs.map((p) => (
                    <img
                      key={p.id}
                      src={p.thumbnail_url}
                      alt={p.brand_name}
                      loading="lazy"
                      className="flk-folder-thumb"
                      onError={() =>
                        setFailedThumbIds((prev) => ({
                          ...prev,
                          [`${f.id}:${p.id}`]: true,
                        }))
                      }
                    />
                  ))}
                </div>
              )}

              {f.description && (
                <div
                  className="flk-muted flk-truncate"
                  style={{ fontSize: 11, width: "100%", textAlign: "left" }}
                >
                  {f.description}
                </div>
              )}
            </button>

            {subtree.length > 0 && (
              <div className="flk-folder-children">
                {subtree.map(({ folder: sub, level }) => {
                  const subCount = sub.total_ads_count ?? sub.saved_ads_count ?? 0;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className="flk-subfolder-row"
                      style={level > 0 ? { paddingLeft: 10 + level * 12 } : undefined}
                      onClick={() =>
                        void ctx.callTool("get_folder_ads", {
                          folder_id: sub.id,
                        })
                      }
                    >
                      <span className="flk-row" style={{ gap: 6, minWidth: 0 }}>
                        <span className="flk-tree-elbow">↳</span>
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 999,
                            backgroundColor: sub.accent_color || f.accent_color || "#0027eb",
                            flexShrink: 0,
                          }}
                        />
                        <span className="flk-truncate">{sub.name}</span>
                      </span>
                      <span className="flk-muted" style={{ fontSize: 10.5, flexShrink: 0 }}>
                        {subCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
