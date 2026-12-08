import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSessionSnapshot,
  type NimiShellElement,
} from "@nimiplatform/app-shell";
import { ChatModelContext } from "./chat-model";
import { McpAvailabilityContext, useMcpAvailability } from "../mcp/availability";
import { NEXTCHAT_SLOT_IDS } from "./slots";
import "./kit.css";
import "../styles/globals.scss";
import "../styles/markdown.scss";
import "../styles/highlight.scss";

const Home = lazy(() =>
  import("../components/home").then((module) => ({ default: module.Home })),
);

const EMPTY_SNAPSHOT: NimiAppSessionSnapshot = Object.freeze({
  identity: { status: "checking" as const },
  runtime: { status: "disconnected" as const },
  busy: "none" as const,
  issue: null,
  pendingRevocation: false,
  webView: null,
});

function useNimiShellState() {
  const [state, setState] = useState<{
    shell: NimiShellElement | null;
    snapshot: NimiAppSessionSnapshot;
    scope: NimiAppScope | null;
    slotVersion: number;
  }>(() => {
    const shell = getNimiShell();
    return {
      shell,
      snapshot: shell?.snapshot ?? EMPTY_SNAPSHOT,
      scope: shell?.scope ?? null,
      slotVersion: 0,
    };
  });

  useEffect(() => {
    const controller = new AbortController();
    let detach: (() => void) | null = null;

    const bind = (el: NimiShellElement) => {
      const sync = (bumpSlot = false) => {
        setState((prev) => ({
          shell: el,
          snapshot: el.snapshot,
          scope: el.scope,
          slotVersion: bumpSlot ? prev.slotVersion + 1 : prev.slotVersion,
        }));
      };
      const onState = () => sync(false);
      const onSlot = () => sync(true);
      sync(true);
      el.addEventListener("nimi:state-change", onState);
      el.addEventListener("nimi:scope-change", onState);
      el.addEventListener("nimi:slot-change", onSlot);
      detach = () => {
        el.removeEventListener("nimi:state-change", onState);
        el.removeEventListener("nimi:scope-change", onState);
        el.removeEventListener("nimi:slot-change", onSlot);
      };
    };

    const existing = getNimiShell();
    if (existing?.ready) {
      bind(existing);
    } else {
      void waitForNimiShell({ signal: controller.signal, timeoutMs: 0 })
        .then((el) => {
          if (!controller.signal.aborted) bind(el);
        })
        .catch(() => {});
    }

    return () => {
      controller.abort();
      detach?.();
    };
  }, []);

  return state;
}

function Workspace({ platform }: { platform: "desktop" | "web" }) {
  const { shell, snapshot, scope, slotVersion } = useNimiShellState();
  const mcpEnabled = useMcpAvailability(scope);
  const [model, setModel] = useState<
    "checking" | "missing" | "blocked" | "ready" | "unavailable"
  >("checking");

  useEffect(() => {
    if (!scope) return;
    let active = true;
    setModel("checking");
    scope.client.aiConfig
      .get({ slotId: NEXTCHAT_SLOT_IDS.main })
      .then(
        ({ effectiveSelections }) => {
          if (active) {
            setModel(
              effectiveSelections.find(
                (item) => item.capabilityContract === "text.generate",
              )?.state ?? "missing",
            );
          }
        },
        () => {
          if (active) setModel("unavailable");
        },
      );
    return () => {
      active = false;
    };
  }, [scope, slotVersion]);

  const signedIn = snapshot.identity.status === "signed-in";
  const viewKey =
    snapshot.webView?.viewKey ??
    (snapshot.identity.status === "signed-in"
      ? snapshot.identity.viewKey
      : scope?.viewKey) ??
    null;
  const readyForWorkspace =
    platform === "web" ? Boolean(signedIn && viewKey) : Boolean(scope && viewKey);

  return (
    <div className="nextchat-frame">
      {(platform === "desktop" || signedIn) && (
        <div className="nextchat-config-bar">
          <div className="nextchat-model-pills">
            <nimi-model-pill slot-id="main" />
            <nimi-model-pill slot-id="image" />
            <nimi-model-pill slot-id="speech" />
            <nimi-model-pill slot-id="realtime" />
          </div>
          <nimi-status-pill variant="compact" align="end" />
        </div>
      )}
      <main className="nextchat-product">
        {readyForWorkspace && viewKey ? (
          <div className="nextchat-workspace" key={viewKey}>
            <Suspense fallback={<p>NextChat…</p>}>
              <ChatModelContext.Provider
                value={{
                  state: scope ? model : "disconnected",
                  open: () =>
                    (shell ?? getNimiShell())?.openModelDrawer(
                      NEXTCHAT_SLOT_IDS.main,
                    ),
                }}
              >
                <McpAvailabilityContext.Provider value={mcpEnabled}>
                  <Home />
                </McpAvailabilityContext.Provider>
              </ChatModelContext.Provider>
            </Suspense>
          </div>
        ) : null}
      </main>
    </div>
  );
}

export function mountNextChat(platform: "desktop" | "web") {
  const root = createRoot(document.getElementById("root")!);
  root.render(<Workspace platform={platform} />);
  return () => {
    root.unmount();
  };
}
