import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type {
  AppActionsContext,
  FlakeViewPayload,
} from "./types";
import {
  FlakeLogoMark,
  IconAward,
  IconBack,
  IconExternal,
  IconFolder,
  IconRadar,
  IconSparkles,
  IconStore,
} from "./icons";
import { OverviewView } from "./views/OverviewView";
import { ShopsView } from "./views/ShopsView";
import { ShopDetailView } from "./views/ShopDetailView";
import { AdsView } from "./views/AdsView";
import { AdDetailView } from "./views/AdDetailView";
import { HooksFunnelsView } from "./views/HooksFunnelsView";
import { CompareView } from "./views/CompareView";
import { FoldersView } from "./views/FoldersView";
import { ActionResultViews } from "./views/ActionResultViews";

function extractResultErrorText(result: {
  content?: Array<{ type?: string; text?: string }>;
}): string {
  const firstText = result.content?.find((c) => c.type === "text" && c.text)?.text;
  if (!firstText) return "Der opstod en ukendt fejl i Flake.";
  try {
    const parsed = JSON.parse(firstText) as { error?: string };
    if (parsed && typeof parsed.error === "string") return parsed.error;
  } catch {
    // Plain text error
  }
  return firstText;
}

function PayloadView({
  payload,
  ctx,
}: {
  payload: FlakeViewPayload;
  ctx: AppActionsContext;
}) {
  switch (payload.view) {
    case "overview":
    case "workspace":
      return (
        <OverviewView
          totals={payload.totals}
          topShops={payload.top_10_shops}
          folders={payload.folders}
          topAds={payload.top_ads}
          ctx={ctx}
        />
      );
    case "shops":
      return (
        <ShopsView
          totalMatched={payload.total_matched}
          filters={payload.filters}
          shops={payload.shops}
          ctx={ctx}
        />
      );
    case "shop_detail":
      return (
        <ShopDetailView
          shop={payload.shop}
          folders={payload.folders || []}
          ctx={ctx}
        />
      );
    case "ads":
    case "leaderboard":
      return (
        <AdsView
          mode={payload.view}
          totalMatched={payload.total_matched}
          offset={payload.offset}
          limit={payload.limit}
          resolvedBrand={payload.resolved_brand}
          filters={payload.filters}
          ads={payload.ads}
          folders={payload.folders}
          ctx={ctx}
        />
      );
    case "folder_ads":
      return (
        <AdsView
          mode="folder_ads"
          totalMatched={payload.total_ads}
          offset={0}
          limit={payload.ads.length}
          filters={{ folder_id: payload.folder.id }}
          ads={payload.ads}
          folders={payload.folders}
          folder={payload.folder}
          ctx={ctx}
        />
      );
    case "ad_detail":
      return <AdDetailView ad={payload.ad} ctx={ctx} />;
    case "hooks_funnels":
      return (
        <HooksFunnelsView
          scope={payload.scope}
          totalAdsScanned={payload.total_ads_scanned}
          spokenHooks={payload.spoken_hooks}
          dedicatedLandingPages={payload.dedicated_landing_pages}
          discoveredSitemapFunnels={payload.discovered_sitemap_funnels}
          ctx={ctx}
        />
      );
    case "compare":
      return (
        <CompareView
          shops={payload.shops}
          techOverlap={payload.tech_overlap}
          ctx={ctx}
        />
      );
    case "folders":
      return <FoldersView folders={payload.folders} ctx={ctx} />;
    case "folder_action":
    case "save_ad_action":
    case "notes_action":
    case "lp_audit":
    case "transcript":
    case "scout_result":
    case "import_result":
    case "error":
      return <ActionResultViews payload={payload} ctx={ctx} />;
  }
}

export function FlakeApp() {
  const appRef = useRef<App | null>(null);
  const payloadRef = useRef<FlakeViewPayload | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [payload, setPayload] = useState<FlakeViewPayload | null>(null);
  const [history, setHistory] = useState<FlakeViewPayload[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [canMessage, setCanMessage] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    payloadRef.current = payload;
  }, [payload]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 2600);
  }, []);

  useEffect(() => {
    const app = new App({ name: "Flake", version: "2.0.0" });
    appRef.current = app;

    const applyHostCtx = (ctx: ReturnType<App["getHostContext"]>) => {
      if (!ctx) return;
      if (ctx.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.setAttribute("data-theme", ctx.theme);
      }
      if (ctx.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
    };

    app.onhostcontextchanged = (params) => {
      applyHostCtx(params);
    };

    app.ontoolinput = () => {
      setLoading(true);
    };

    app.ontoolcancelled = () => {
      setLoading(false);
    };

    app.ontoolresult = (result) => {
      const sc = result?.structuredContent;
      if (sc && typeof sc === "object" && "view" in sc) {
        setPayload(sc as unknown as FlakeViewPayload);
        setHistory([]);
        setLoading(false);
        return;
      }
      if (result?.isError) {
        setPayload({
          view: "error",
          app_url: "https://app.tryflake.com",
          error: extractResultErrorText(result),
        });
      }
      setLoading(false);
    };

    let cancelled = false;
    app
      .connect()
      .then(() => {
        if (cancelled) return;
        applyHostCtx(app.getHostContext());
        const caps = app.getHostCapabilities() as
          | { message?: unknown }
          | undefined;
        setCanMessage(Boolean(caps?.message));
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const callTool = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
      options?: { pushHistory?: boolean; stayOnView?: boolean }
    ): Promise<FlakeViewPayload | null> => {
      const app = appRef.current;
      if (!app) {
        toast("Forbinder til Flake...");
        return null;
      }

      setLoading(true);
      try {
        const res = await app.callServerTool({ name, arguments: args });
        const sc = res?.structuredContent;

        if (res?.isError) {
          const errMsg =
            sc && typeof sc === "object" && "error" in sc && typeof sc.error === "string"
              ? sc.error
              : extractResultErrorText(res);
          toast(errMsg);
          if (!options?.stayOnView) {
            if (options?.pushHistory !== false && payloadRef.current) {
              setHistory((prev) => [...prev.slice(-11), payloadRef.current!]);
            }
            setPayload({
              view: "error",
              app_url: payloadRef.current?.app_url || "https://app.tryflake.com",
              error: errMsg,
              tool: name,
            });
          }
          return null;
        }

        if (sc && typeof sc === "object" && "view" in sc) {
          const next = sc as unknown as FlakeViewPayload;
          if (!options?.stayOnView) {
            if (options?.pushHistory !== false && payloadRef.current) {
              setHistory((prev) => [...prev.slice(-11), payloadRef.current!]);
            }
            setPayload(next);
          }
          return next;
        }

        return null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Tool-kald fejlede.";
        toast(msg);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  const openLink = useCallback((url: string) => {
    if (!url) return;
    const app = appRef.current;
    if (app) {
      app.openLink({ url }).catch(() => {
        window.open(url, "_blank", "noopener,noreferrer");
      });
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, []);

  const sendMessage = useCallback(
    async (text: string) => {
      const app = appRef.current;
      if (!app) return;
      try {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text }],
        });
        if (res?.isError) {
          toast("Værten kunne ikke sende beskeden til chatten.");
        } else {
          toast("Sendt til chatten");
        }
      } catch {
        toast("Kunne ikke sende besked til chatten.");
      }
    },
    [toast]
  );

  const ctx = useMemo<AppActionsContext>(
    () => ({
      callTool,
      openLink,
      sendMessage,
      canMessage,
      toast,
    }),
    [callTool, openLink, sendMessage, canMessage, toast]
  );

  const goBack = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      const last = copy.pop()!;
      setPayload(last);
      return copy;
    });
  };

  const view = payload?.view;
  const appUrl = payload?.app_url || "https://app.tryflake.com";

  return (
    <div className="flk-shell">
      <header className="flk-topbar">
        <div className="flk-brand-row">
          {history.length > 0 && (
            <button
              type="button"
              className="flk-btn flk-btn-sm"
              onClick={goBack}
              title="Tilbage til forrige visning"
            >
              <IconBack size={13} />
              <span>Tilbage</span>
            </button>
          )}
          <button
            type="button"
            className="flk-nav-btn"
            style={{ padding: "4px 6px", color: "var(--flk-text)" }}
            onClick={() => callTool("get_catalog_overview", {})}
            title="Flake Overblik"
          >
            <FlakeLogoMark size={18} />
            <span className="flk-brand-name">Flake</span>
          </button>
        </div>

        <nav className="flk-nav" aria-label="Flake navigation">
          <button
            type="button"
            className={`flk-nav-btn${
              view === "overview" || view === "workspace" ? " active" : ""
            }`}
            onClick={() => callTool("get_catalog_overview", {})}
          >
            <IconRadar size={13} />
            <span>Overblik</span>
          </button>
          <button
            type="button"
            className={`flk-nav-btn${
              view === "shops" || view === "shop_detail" || view === "compare"
                ? " active"
                : ""
            }`}
            onClick={() => callTool("list_shops", {})}
          >
            <IconStore size={13} />
            <span>Shops</span>
          </button>
          <button
            type="button"
            className={`flk-nav-btn${view === "leaderboard" ? " active" : ""}`}
            onClick={() => callTool("get_winning_ads_leaderboard", { limit: 15 })}
          >
            <IconAward size={13} />
            <span>Vindere</span>
          </button>
          <button
            type="button"
            className={`flk-nav-btn${
              view === "ads" || view === "ad_detail" ? " active" : ""
            }`}
            onClick={() => callTool("search_ads", { sort_by: "top", limit: 15 })}
          >
            <IconSparkles size={13} />
            <span>Ads</span>
          </button>
          <button
            type="button"
            className={`flk-nav-btn${view === "hooks_funnels" ? " active" : ""}`}
            onClick={() => callTool("get_shop_hooks_and_funnels", {})}
          >
            <span>Hooks & LP</span>
          </button>
          <button
            type="button"
            className={`flk-nav-btn${
              view === "folders" || view === "folder_ads" ? " active" : ""
            }`}
            onClick={() => callTool("list_folders", {})}
          >
            <IconFolder size={13} />
            <span>Mapper</span>
          </button>
          <button
            type="button"
            className="flk-btn flk-btn-sm"
            onClick={() => openLink(appUrl)}
            title="Åbn Flake i browser"
          >
            <IconExternal size={12} />
            <span>App</span>
          </button>
        </nav>
      </header>

      {loading && <div className="flk-loading-bar" aria-label="Indlæser..." />}

      <main className="flk-body">
        {!payload ? (
          <div className="flk-card-sub" style={{ padding: 24, textAlign: "center" }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <FlakeLogoMark size={20} />
              <span style={{ fontWeight: 700, fontSize: 14 }}>
                {loading ? "Henter Flake-data..." : "Flake MCP App er klar"}
              </span>
            </div>
            <div className="flk-muted" style={{ fontSize: 12, marginTop: 6 }}>
              Vælg en fane i topbaren eller kør en Flake-handling fra chatten.
            </div>
            {!loading && (
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="flk-btn flk-btn-primary"
                  onClick={() => callTool("get_catalog_overview", {}, { pushHistory: false })}
                >
                  Indlæs Flake Workspace
                </button>
              </div>
            )}
          </div>
        ) : (
          <PayloadView payload={payload} ctx={ctx} />
        )}
      </main>

      {toastMsg && (
        <div className="flk-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
