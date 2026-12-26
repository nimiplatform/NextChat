import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from "@nimiplatform/app-shell";

export interface WorkspaceBinding {
  readonly kind: "guest" | "account";
  readonly key: string;
  readonly prefix: string;
}

export const GUEST_WORKSPACE: WorkspaceBinding = Object.freeze({
  kind: "guest",
  key: "guest",
  prefix: "nextchat-guest:",
});

export interface WorkspaceLifecycleState {
  readonly revoked: boolean;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason | null;
  readonly viewKey: string | null;
  readonly clearPrivateEpoch: number;
}

export const INITIAL_WORKSPACE_LIFECYCLE: WorkspaceLifecycleState =
  Object.freeze({
    revoked: false,
    retained: false,
    reason: null,
    viewKey: null,
    clearPrivateEpoch: 0,
  });

export interface ScopeChangeDetail {
  readonly scope: NimiAppScope | null;
  readonly viewKey: string | null;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason;
}

export function applyScopeChange(
  state: WorkspaceLifecycleState,
  detail: ScopeChangeDetail,
  snapshot?: NimiAppSessionSnapshot | null,
): WorkspaceLifecycleState {
  if (snapshot?.revoked || detail.reason === "revoked") return applyRevoked(state);
  const nextViewKey = detail.viewKey;
  if (detail.reason === "connected") {
    return {
      revoked: false,
      retained: false,
      reason: "connected",
      viewKey: nextViewKey,
      clearPrivateEpoch: state.clearPrivateEpoch,
    };
  }
  if (detail.reason === "transient-disconnect" && detail.retained) {
    return {
      revoked: false,
      retained: true,
      reason: "transient-disconnect",
      viewKey: nextViewKey ?? state.viewKey,
      clearPrivateEpoch: state.clearPrivateEpoch,
    };
  }
  if (detail.reason === "signed-out") {
    // Explicit sign-out clears revocation lock and invalidates private caches.
    return {
      revoked: false,
      retained: false,
      reason: "signed-out",
      viewKey: null,
      clearPrivateEpoch: state.clearPrivateEpoch + 1,
    };
  }
  return {
    revoked: state.revoked,
    retained: false,
    reason: detail.reason,
    viewKey: detail.retained ? nextViewKey : null,
    clearPrivateEpoch: state.clearPrivateEpoch + 1,
  };
}

export function applyRevoked(
  state: WorkspaceLifecycleState,
): WorkspaceLifecycleState {
  if (state.revoked) return state;
  return {
    revoked: true,
    retained: false,
    reason: "revoked",
    viewKey: null,
    clearPrivateEpoch: state.clearPrivateEpoch + 1,
  };
}

export function applySnapshotLifecycle(
  state: WorkspaceLifecycleState,
  snapshot: NimiAppSessionSnapshot,
): WorkspaceLifecycleState {
  const { identity, runtime, view } = snapshot;
  if (snapshot.revoked) return applyRevoked(state);
  if (identity.status === "signed-out" ||
      (runtime.status === "disconnected" && runtime.reason === "signed-out")) {
    const shouldClear =
      state.revoked ||
      state.retained ||
      state.viewKey !== null ||
      (state.reason !== null && state.reason !== "signed-out");
    return {
      revoked: false,
      retained: false,
      reason: "signed-out",
      viewKey: null,
      clearPrivateEpoch: shouldClear
        ? state.clearPrivateEpoch + 1
        : state.clearPrivateEpoch,
    };
  }
  if (view) {
    return {
      revoked: false,
      retained: view.scope === null,
      reason: view.scope ? "connected" : "transient-disconnect",
      viewKey: view.viewKey,
      clearPrivateEpoch: state.clearPrivateEpoch,
    };
  }
  if (
    runtime.status === "disconnected" &&
    runtime.reason === "manual-disconnect"
  ) {
    const shouldClear =
      state.retained ||
      state.viewKey !== null ||
      (state.reason !== null &&
        state.reason !== "manual-disconnect" &&
        state.reason !== "signed-out");
    return {
      revoked: state.revoked,
      retained: false,
      reason: "manual-disconnect",
      viewKey: null,
      clearPrivateEpoch: shouldClear
        ? state.clearPrivateEpoch + 1
        : state.clearPrivateEpoch,
    };
  }
  return state;
}

export function admittedWorkspace(
  platform: "desktop" | "web",
  snapshot: NimiAppSessionSnapshot,
  lifecycle?: Pick<WorkspaceLifecycleState, "revoked" | "retained" | "reason">,
  desktopPrefix?: string | null,
): { key: string; prefix: string } | null {
  const { identity, view, runtime } = snapshot;
  if (
    identity.status !== "signed-in" ||
    identity.signal.aborted ||
    !view ||
    snapshot.revoked ||
    lifecycle?.revoked
  ) {
    return null;
  }
  if (
    runtime.status === "disconnected" &&
    (runtime.reason === "manual-disconnect" || runtime.reason === "signed-out")
  ) {
    return null;
  }
  if (
    lifecycle &&
    runtime.status !== "connected" &&
    !lifecycle.retained &&
    (lifecycle.reason === "manual-disconnect" ||
      lifecycle.reason === "signed-out" ||
      lifecycle.reason === "revoked" ||
      lifecycle.reason === "session-changed")
  ) {
    return null;
  }
  if (platform === "desktop") {
    return desktopPrefix && (view.scope || lifecycle?.retained)
      ? { key: view.viewKey, prefix: desktopPrefix }
      : null;
  }

  const id = identity.user?.accountId;
  if (!id) return null;
  return {
    key: view.viewKey,
    prefix: `nextchat:${encodeURIComponent(id)}:`,
  };
}

export function resolveWorkspace(
  platform: "desktop" | "web",
  snapshot: NimiAppSessionSnapshot,
  lifecycle?: Pick<WorkspaceLifecycleState, "revoked" | "retained" | "reason">,
  desktopPrefix?: string | null,
): WorkspaceBinding | null {
  if (snapshot.revoked || lifecycle?.revoked) return null;
  const admitted = admittedWorkspace(platform, snapshot, lifecycle, desktopPrefix);
  if (admitted) {
    return {
      kind: "account",
      key: admitted.key,
      prefix: admitted.prefix,
    };
  }
  if (snapshot.identity.status === "checking" ||
      (platform === "desktop" && snapshot.identity.status === "signed-in" && snapshot.view)) {
    return null;
  }
  return GUEST_WORKSPACE;
}

// Monotonic per-document fence for admitted authenticated accounts: once an
// account is admitted, switching to a different account or view binding forces
// a document reload rather than retargeting live stores across accounts.
let admittedOwner: { key: string; prefix: string } | null = null;
type ActiveWorkspace = WorkspaceBinding & { readonly signal: AbortSignal };
let activeOwner: ActiveWorkspace | null = null;
let lifetime: AbortController | null = null;

function setActive(view: WorkspaceBinding | null) {
  lifetime?.abort();
  lifetime = view ? new AbortController() : null;
  activeOwner = view && lifetime ? { ...view, signal: lifetime.signal } : null;
}

export function bindWorkspace(view: { key: string; prefix: string }) {
  admittedOwner ??= { key: view.key, prefix: view.prefix };
  const matches =
    admittedOwner.key === view.key && admittedOwner.prefix === view.prefix;
  if (matches) {
    setActive({ kind: "account", key: view.key, prefix: view.prefix });
  }
  return matches;
}

export function activateWorkspace(view: WorkspaceBinding | null): boolean {
  if (!view) {
    setActive(null);
    return true;
  }
  if (view.kind === "account") {
    return bindWorkspace(view);
  }
  setActive(view);
  return true;
}

export function activeWorkspace(): ActiveWorkspace | null {
  return activeOwner;
}

export function isGuestWorkspace(): boolean {
  return activeOwner?.kind === "guest";
}

export function storageKey(name: string) {
  if (!activeOwner) throw new Error("NextChat workspace is not active.");
  return activeOwner.prefix + name;
}
