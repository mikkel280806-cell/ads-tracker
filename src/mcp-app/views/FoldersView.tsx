import React, { useState } from "react";
import type { AppActionsContext, McpFolder } from "../types";
import { IconFolder, IconPlus, IconTrash } from "../icons";

const ACCENT_COLORS = ["#0027eb", "#0f172a", "#0ea5e9", "#16a34a", "#d97706", "#e11d48"];

export function FoldersView({
  folders,
  ctx,
}: {
  folders: McpFolder[];
  ctx: AppActionsContext;
}) {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [color, setColor] = useState("#0027eb");
  const [creating, setCreating] = useState(false);

  const createFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    await ctx.callTool("manage_folder", {
      action: "create",
      name: name.trim(),
      description: desc.trim() || "Swipe-file folder",
      accent_color: color,
    });
    setCreating(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="flk-between">
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>
            Swipe-File Mapper ({folders.length})
          </div>
          <div className="flk-muted" style={{ fontSize: 12 }}>
            Klik på en mappe for at åbne gemte kreativer, eller opret en ny mappe herunder.
          </div>
        </div>
      </div>

      {/* Create New Folder Form */}
      <form className="flk-card-sub" onSubmit={(e) => void createFolder(e)}>
        <div className="flk-row" style={{ flexWrap: "wrap", gap: 6 }}>
          <input
            className="flk-input"
            style={{ flex: "1 1 160px" }}
            placeholder="Nyt mappenavn (fx Q4 Hooks)..."
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            className="flk-input"
            style={{ flex: "1 1 180px" }}
            placeholder="Kort beskrivelse (valgfri)..."
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <div className="flk-row" style={{ gap: 4 }}>
            {ACCENT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 999,
                  backgroundColor: c,
                  border: color === c ? "2px solid var(--flk-text)" : "2px solid transparent",
                }}
              />
            ))}
          </div>
          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="flk-btn flk-btn-primary"
          >
            <IconPlus size={13} />
            {creating ? "Opretter..." : "Opret mappe"}
          </button>
        </div>
      </form>

      {/* Folder Grid */}
      {folders.length === 0 ? (
        <div className="flk-card flk-muted" style={{ textAlign: "center", padding: 24 }}>
          Ingen mapper endnu — opret din første mappe ovenfor.
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 10 }}>
          {folders.map((f) => (
            <div key={f.id} className="flk-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="flk-between">
                <button
                  type="button"
                  onClick={() => void ctx.callTool("get_folder_ads", { folder_id: f.id })}
                  style={{
                    border: "none",
                    background: "transparent",
                    padding: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontWeight: 700,
                    fontSize: 13.5,
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 999,
                      backgroundColor: f.accent_color || "#0027eb",
                      flexShrink: 0,
                    }}
                  />
                  <span className="flk-truncate">{f.name}</span>
                </button>
                <span className="flk-pill">{f.saved_ads_count ?? 0} ads</span>
              </div>

              {f.description && (
                <div className="flk-muted flk-clamp-2" style={{ fontSize: 11.5 }}>
                  {f.description}
                </div>
              )}

              {f.preview_ads && f.preview_ads.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {f.preview_ads.map((p) => (
                    <div
                      key={p.id}
                      className="flk-card-sub flk-truncate"
                      style={{ padding: "5px 8px", fontSize: 11 }}
                    >
                      <strong>{p.brand_name}:</strong> {p.headline || p.media_type}
                    </div>
                  ))}
                </div>
              )}

              <div className="flk-between" style={{ marginTop: "auto", paddingTop: 4 }}>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm flk-btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => void ctx.callTool("get_folder_ads", { folder_id: f.id })}
                >
                  <IconFolder size={12} />
                  Åbn mappe
                </button>
                <button
                  type="button"
                  className="flk-btn flk-btn-sm"
                  title="Slet mappe"
                  onClick={() =>
                    void ctx.callTool("manage_folder", {
                      action: "delete",
                      folder_id: f.id,
                    })
                  }
                >
                  <IconTrash size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
