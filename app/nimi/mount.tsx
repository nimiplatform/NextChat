import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppSessionSnapshot,
  type NimiShellElement,
  type NimiShellEvents,
} from "@nimiplatform/app-shell";
import { ChatControllerPool } from "../client/controller";
import {
  McpAvailabilityContext,
  useMcpAvailability,
} from "../mcp/availability";
import {
  purgePersistedStores,
  rehydratePersistedStores,
} from "../utils/store-registry";
import {
  activateWorkspace,
  activeWorkspace,
  applyRevoked,
  applyScopeChange,
  applySnapshotLifecycle,
  INITIAL_WORKSPACE_LIFECYCLE,
  resolveWorkspace,
  type WorkspaceBinding,
  type WorkspaceLifecycleState,
} from "./workspace";
import { useDesktopWorkspace } from "./desktop-workspace";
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
  revoked: false,
  view: null,
  webView: null,
});

function useNimiShellState() {
  const [state, setState] = useState<{
    snapshot: NimiAppSessionSnapshot;
    lifecycle: WorkspaceLifecycleState;
  }>(() => {
    const shell = getNimiShell();
    const snapshot = shell?.snapshot ?? EMPTY_SNAPSHOT;
    return {
      snapshot,
      lifecycle: applySnapshotLifecycle(
        INITIAL_WORKSPACE_LIFECYCLE,
        snapshot,
      ),
    };
  });

  useEffect(() => {
    const controller = new AbortController();
    let detach: (() => void) | null = null;

    const bind = (el: NimiShellElement) => {
      const onState = () => {
        setState((prev) => ({
          snapshot: el.snapshot,
          lifecycle: applySnapshotLifecycle(
            prev.lifecycle,
            el.snapshot,
          ),
        }));
      };
      const onScopeChange = (event: NimiShellEvents["nimi:scope-change"]) => {
        setState((prev) => ({
          snapshot: el.snapshot,
          lifecycle: applyScopeChange(prev.lifecycle, event.detail, el.snapshot),
        }));
      };
      const onRevoked = () => {
        setState((prev) => ({
          snapshot: el.snapshot,
          lifecycle: applyRevoked(prev.lifecycle),
        }));
      };
      onState();
      el.addEventListener("nimi:state-change", onState);
      el.addEventListener("nimi:scope-change", onScopeChange);
      el.addEventListener("nimi:revoked", onRevoked);
      detach = () => {
        el.removeEventListener("nimi:state-change", onState);
        el.removeEventListener("nimi:scope-change", onScopeChange);
        el.removeEventListener("nimi:revoked", onRevoked);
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

export function Workspace({
  platform,
  onReload,
}: {
  platform: "desktop" | "web";
  onReload?: () => void;
}) {
  const { snapshot, lifecycle } = useNimiShellState();
  const isRevoked = snapshot.revoked || lifecycle.revoked;
  const scope = isRevoked ? null : (snapshot.view?.scope ?? null);
  const mcpEnabled = useMcpAvailability(scope, lifecycle.clearPrivateEpoch);

  const desktop = useDesktopWorkspace(platform, snapshot, lifecycle);
  const chinese = navigator.language.startsWith("zh");
  const target = resolveWorkspace(platform, snapshot, lifecycle, desktop.prefix);
  const targetKind = target?.kind ?? null;
  const targetKey = target?.key ?? null;
  const targetPrefix = target?.prefix ?? null;
  const clearEpoch = lifecycle.clearPrivateEpoch;

  const [bound, setBound] = useState<{
    workspace: WorkspaceBinding;
    epoch: number;
  } | null>(null);
  const transitionRef = useRef(0);
  const transitionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastClearEpochRef = useRef(clearEpoch);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useLayoutEffect(() => {
    return () => {
      transitionRef.current++;
      activateWorkspace(null);
      ChatControllerPool.stopAll();
      purgePersistedStores();
    };
  }, []);

  const matchesTarget =
    target !== null &&
    bound !== null &&
    bound.workspace.kind === target.kind &&
    bound.workspace.key === target.key &&
    bound.workspace.prefix === target.prefix &&
    bound.epoch === clearEpoch;

  useLayoutEffect(() => {
    const next: WorkspaceBinding | null =
      targetKind && targetKey !== null && targetPrefix !== null
        ? { kind: targetKind, key: targetKey, prefix: targetPrefix }
        : null;
    // Some stores may already hold private data before Home is ready.
    const previous = activeWorkspace();
    if (
      next && previous &&
      previous.kind === next.kind &&
      previous.key === next.key &&
      previous.prefix === next.prefix &&
      lastClearEpochRef.current === clearEpoch
    ) {
      return;
    }

    const transitionId = ++transitionRef.current;
    setLoadFailed(false);
    setBound(null);
    activateWorkspace(null);
    const shouldPurge =
      previous !== null ||
      clearEpoch > lastClearEpochRef.current ||
      next === null;
    lastClearEpochRef.current = clearEpoch;

    if (shouldPurge) {
      ChatControllerPool.stopAll();
      purgePersistedStores();
    }

    if (!next) {
      const cleanup = transitionQueueRef.current.then(() => {
        if (transitionId !== transitionRef.current) return;
        ChatControllerPool.stopAll();
        purgePersistedStores();
        activateWorkspace(null);
      });
      transitionQueueRef.current = cleanup.catch(() => {});
      return;
    }

    const run = transitionQueueRef.current.then(async () => {
      if (transitionId !== transitionRef.current) return;
      if (shouldPurge) {
        ChatControllerPool.stopAll();
        purgePersistedStores();
      }
      // Register the stores used by lazy pages before the first read, so a
      // failed restore cannot leave a writable, empty Home behind.
      await Promise.all([
        import("../store/index"),
        import("../store/mask"),
        import("../store/prompt"),
        import("../store/sd"),
        import("../store/sync"),
      ]);
      if (transitionId !== transitionRef.current) return;
      if (!activateWorkspace(next)) {
        ChatControllerPool.stopAll();
        purgePersistedStores();
        activateWorkspace(null);
        (onReload ?? (() => window.location.reload()))();
        return;
      }
      await rehydratePersistedStores();
      if (transitionId !== transitionRef.current) return;
      setBound({ workspace: next, epoch: clearEpoch });
    });
    transitionQueueRef.current = run.catch(() => {
      if (transitionId !== transitionRef.current) return;
      activateWorkspace(null);
      purgePersistedStores();
      setLoadFailed(true);
    });
  }, [targetKind, targetKey, targetPrefix, clearEpoch, onReload, retry]);

  return (
    <main className="nextchat-product">
      {matchesTarget ? (
        <div
          className="nextchat-workspace"
          key={`${target.kind}:${target.key}`}
        >
          <Suspense fallback={<div className="nextchat-loading">NextChat…</div>}>
            <McpAvailabilityContext.Provider value={mcpEnabled}>
              <Home />
            </McpAvailabilityContext.Provider>
          </Suspense>
        </div>
      ) : desktop.failed || (loadFailed && target) ? (
        <div className="nextchat-loading" role="alert">
          {chinese ? "无法打开聊天记录。" : "Couldn’t open your chats."}
          <button
            type="button"
            onClick={desktop.failed ? desktop.retry : () => setRetry((n) => n + 1)}
          >
            {chinese ? "重试" : "Retry"}
          </button>
        </div>
      ) : !isRevoked && (desktop.pending || snapshot.identity.status === "checking" || target !== null) ? (
        <div className="nextchat-loading">NextChat…</div>
      ) : null}
    </main>
  );
}

export function mountNextChat(platform: "desktop" | "web") {
  const root = createRoot(document.getElementById("root")!);
  root.render(<Workspace platform={platform} />);
  return () => {
    root.unmount();
  };
}
