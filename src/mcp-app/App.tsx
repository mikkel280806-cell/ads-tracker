import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type { AppActionsContext, FlakeViewPayload } from "./types";
import { IconBack } from "./icons";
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
  if (!firstText) return "Der opstod en ukendt fejl.";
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
          breadcrumb={payload.breadcrumb}
          subfolders={payload.subfolders}
          ctx={ctx}
        />
      );
    case "ad_detail":
      return (
        <AdDetailView
          key={payload.ad.id}
          ad={payload.ad}
          focusSection={payload.focus_section}
          analysisNotice={payload.analysis_notice}
          ctx={ctx}
        />
      );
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
    }, 2400);
  }, []);

  useEffect(() => {
    const app = new App({ name: "Flake", version: "2.2.0" });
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
        toast("Forbinder...");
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
        const msg = err instanceof Error ? err.message : "Kunne ikke hente data.";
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
          toast("Kunne ikke sende til chatten.");
        } else {
          toast("Sendt til chatten");
        }
      } catch {
        toast("Kunne ikke sende til chatten.");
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

  return (
    <div className="flk-shell">
      {loading && <div className="flk-loading-bar" aria-label="Indlæser..." />}

      <main className="flk-body">
        {history.length > 0 && (
          <button
            type="button"
            className="flk-back-btn"
            onClick={goBack}
            title="Tilbage"
          >
            <IconBack size={13} />
            <span>Tilbage</span>
          </button>
        )}

        {!payload ? (
          loading ? (
            <div className="flk-caption" style={{ padding: "10px 2px" }}>
              Henter...
            </div>
          ) : (
            <div className="flk-caption" style={{ padding: "10px 2px" }}>
              Ingen data at vise.
            </div>
          )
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
