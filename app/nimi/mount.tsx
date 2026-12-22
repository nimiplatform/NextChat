import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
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
  applyRevoked,
  applyScopeChange,
  applySnapshotLifecycle,
  INITIAL_WORKSPACE_LIFECYCLE,
  isRevocationReasonCode,
  resolveWorkspace,
  type WorkspaceBinding,
  type WorkspaceLifecycleState,
} from "./workspace";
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
    lifecycle: WorkspaceLifecycleState;
  }>(() => {
    const shell = getNimiShell();
    const snapshot = shell?.snapshot ?? EMPTY_SNAPSHOT;
    const scope = shell?.scope ?? null;
    return {
      shell,
      snapshot,
      scope,
      lifecycle: applySnapshotLifecycle(
        INITIAL_WORKSPACE_LIFECYCLE,
        snapshot,
        scope,
      ),
    };
  });

  useEffect(() => {
    const controller = new AbortController();
    let detach: (() => void) | null = null;

    const bind = (el: NimiShellElement) => {
      const onState = () => {
        setState((prev) => ({
          shell: el,
          snapshot: el.snapshot,
          scope: el.scope,
          lifecycle: applySnapshotLifecycle(
            prev.lifecycle,
            el.snapshot,
            el.scope,
          ),
        }));
      };
      const onScopeChange = (event: NimiShellEvents["nimi:scope-change"]) => {
        setState((prev) => ({
          shell: el,
          snapshot: el.snapshot,
          scope: event.detail.scope,
          lifecycle: applyScopeChange(prev.lifecycle, event.detail, el.snapshot),
        }));
      };
      const onRevoked = () => {
        setState((prev) => ({
          shell: el,
          snapshot: el.snapshot,
          scope: null,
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
  const { snapshot, scope, lifecycle } = useNimiShellState();
  const mcpEnabled = useMcpAvailability(scope, lifecycle.clearPrivateEpoch);

  const target = resolveWorkspace(platform, snapshot, lifecycle, scope);
  const targetKind = target?.kind ?? null;
  const targetKey = target?.key ?? null;
  const targetPrefix = target?.prefix ?? null;
  const clearEpoch = lifecycle.clearPrivateEpoch;

  const [bound, setBound] = useState<{
    workspace: WorkspaceBinding;
    epoch: number;
  } | null>(null);
  const boundRef = useRef<{
    workspace: WorkspaceBinding;
    epoch: number;
  } | null>(null);
  const transitionRef = useRef(0);
  const transitionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastClearEpochRef = useRef(clearEpoch);

  const matchesTarget =
    target !== null &&
    bound !== null &&
    bound.workspace.kind === target.kind &&
    bound.workspace.key === target.key &&
    bound.workspace.prefix === target.prefix &&
    bound.epoch === clearEpoch;

  useEffect(() => {
    const next: WorkspaceBinding | null =
      targetKind && targetKey !== null && targetPrefix !== null
        ? { kind: targetKind, key: targetKey, prefix: targetPrefix }
        : null;
    const prevBound = boundRef.current;
    const alreadyBound =
      next !== null &&
      prevBound !== null &&
      prevBound.workspace.kind === next.kind &&
      prevBound.workspace.key === next.key &&
      prevBound.workspace.prefix === next.prefix &&
      prevBound.epoch === clearEpoch;
    if (alreadyBound) {
      return;
    }

    const transitionId = ++transitionRef.current;
    const shouldPurge =
      prevBound !== null ||
      clearEpoch > lastClearEpochRef.current ||
      next === null;
    lastClearEpochRef.current = clearEpoch;

    if (shouldPurge) {
      ChatControllerPool.stopAll();
      purgePersistedStores();
    }

    if (!next) {
      activateWorkspace(null);
      boundRef.current = null;
      setBound(null);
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
      if (!activateWorkspace(next)) {
        ChatControllerPool.stopAll();
        purgePersistedStores();
        activateWorkspace(null);
        boundRef.current = null;
        setBound(null);
        (onReload ?? (() => window.location.reload()))();
        return;
      }
      await rehydratePersistedStores();
      if (transitionId !== transitionRef.current) return;
      const committed = { workspace: next, epoch: clearEpoch };
      boundRef.current = committed;
      setBound(committed);
    });
    transitionQueueRef.current = run.catch(() => {});
  }, [targetKind, targetKey, targetPrefix, clearEpoch, onReload]);

  const isRevoked =
    snapshot.pendingRevocation ||
    isRevocationReasonCode(snapshot.issue?.reasonCode) ||
    lifecycle.revoked;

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
      ) : !isRevoked && (snapshot.identity.status === "checking" || target !== null) ? (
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
