import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from "@nimiplatform/app-shell";

const REVOCATION_REASON_CODES = new Set([
  "RUNTIME_CLIENT_SOURCE_PAUSED",
  "RUNTIME_CLIENT_NOT_ADMITTED",
  "SOURCE_NOT_ALLOWED",
  "RUNTIME_CLIENT_CONTEXT_INVALID",
  "PRIMARY_RUNTIME_BINDING_CHANGED",
  "RUNTIME_CLIENT_SOURCE_CHANGED",
]);

export function isRevocationReasonCode(
  code: string | null | undefined,
): boolean {
  return Boolean(code && REVOCATION_REASON_CODES.has(code));
}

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

export function resolveViewKey(
  snapshot?: NimiAppSessionSnapshot | null,
  scope?: NimiAppScope | null,
  explicitViewKey?: string | null,
): string | null {
  return (
    explicitViewKey ??
    snapshot?.webView?.viewKey ??
    (snapshot?.runtime.status === "connected"
      ? snapshot.runtime.scope.viewKey
      : null) ??
    scope?.viewKey ??
    null
  );
}

export interface WorkspaceLifecycleState {
  readonly revoked: boolean;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason | null;
  readonly viewKey: string | null;
  readonly clearPrivateEpoch: number;
  readonly lockedByRevokedEvent?: boolean;
}

export const INITIAL_WORKSPACE_LIFECYCLE: WorkspaceLifecycleState =
  Object.freeze({
    revoked: false,
    retained: false,
    reason: null,
    viewKey: null,
    clearPrivateEpoch: 0,
    lockedByRevokedEvent: false,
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
  const nextViewKey = resolveViewKey(snapshot, detail.scope, detail.viewKey);
  if (detail.reason === "connected") {
    return {
      revoked: false,
      lockedByRevokedEvent: false,
      retained: false,
      reason: "connected",
      viewKey: nextViewKey,
      clearPrivateEpoch: state.clearPrivateEpoch,
    };
  }
  if (detail.reason === "transient-disconnect" && detail.retained) {
    return {
      revoked: false,
      lockedByRevokedEvent: false,
      retained: true,
      reason: "transient-disconnect",
      viewKey: nextViewKey ?? state.viewKey,
      clearPrivateEpoch: state.clearPrivateEpoch,
    };
  }
  if (detail.reason === "signed-out") {
    if (
      snapshot?.pendingRevocation ||
      isRevocationReasonCode(snapshot?.issue?.reasonCode)
    ) {
      return {
        revoked: true,
        lockedByRevokedEvent: state.lockedByRevokedEvent ?? false,
        retained: false,
        reason: "revoked",
        viewKey: null,
        clearPrivateEpoch: state.revoked
          ? state.clearPrivateEpoch
          : state.clearPrivateEpoch + 1,
      };
    }
    // Explicit sign-out clears revocation lock and invalidates private caches.
    return {
      revoked: false,
      lockedByRevokedEvent: false,
      retained: false,
      reason: "signed-out",
      viewKey: null,
      clearPrivateEpoch: state.clearPrivateEpoch + 1,
    };
  }
  if (detail.reason === "revoked") {
    return {
      revoked: true,
      lockedByRevokedEvent: true,
      retained: false,
      reason: "revoked",
      viewKey: null,
      clearPrivateEpoch: state.clearPrivateEpoch + 1,
    };
  }
  return {
    revoked: state.revoked,
    lockedByRevokedEvent: state.lockedByRevokedEvent ?? false,
    retained: false,
    reason: detail.reason,
    viewKey: detail.retained ? nextViewKey : null,
    clearPrivateEpoch: state.clearPrivateEpoch + 1,
  };
}

export function applyRevoked(
  state: WorkspaceLifecycleState,
): WorkspaceLifecycleState {
  return {
    revoked: true,
    lockedByRevokedEvent: true,
    retained: false,
    reason: "revoked",
    viewKey: null,
    clearPrivateEpoch: state.clearPrivateEpoch + 1,
  };
}

export function applySnapshotLifecycle(
  state: WorkspaceLifecycleState,
  snapshot: NimiAppSessionSnapshot,
  scope?: NimiAppScope | null,
): WorkspaceLifecycleState {
  const { identity, runtime, issue, pendingRevocation } = snapshot;
  // Failed server revocation or active revocation reason codes take precedence
  // over runtime.reason === "signed-out" so revocation lock holds until cleared.
  if (pendingRevocation || isRevocationReasonCode(issue?.reasonCode)) {
    return {
      revoked: true,
      lockedByRevokedEvent: state.lockedByRevokedEvent ?? false,
      retained: false,
      reason: "revoked",
      viewKey: null,
      clearPrivateEpoch: state.revoked
        ? state.clearPrivateEpoch
        : state.clearPrivateEpoch + 1,
    };
  }
  if (runtime.status === "disconnected" && runtime.reason === "signed-out") {
    const shouldClear =
      state.revoked ||
      state.retained ||
      state.viewKey !== null ||
      (state.reason !== null && state.reason !== "signed-out");
    return {
      revoked: false,
      lockedByRevokedEvent: false,
      retained: false,
      reason: "signed-out",
      viewKey: null,
      clearPrivateEpoch: shouldClear
        ? state.clearPrivateEpoch + 1
        : state.clearPrivateEpoch,
    };
  }
  if (identity.status === "signed-out") {
    if (state.lockedByRevokedEvent) {
      return {
        revoked: true,
        lockedByRevokedEvent: true,
        retained: false,
        reason: "revoked",
        viewKey: null,
        clearPrivateEpoch: state.clearPrivateEpoch,
      };
    }
    const shouldClear =
      state.revoked ||
      state.retained ||
      state.viewKey !== null ||
      (state.reason !== null && state.reason !== "signed-out");
    return {
      revoked: false,
      lockedByRevokedEvent: false,
      retained: false,
      reason: "signed-out",
      viewKey: null,
      clearPrivateEpoch: shouldClear
        ? state.clearPrivateEpoch + 1
        : state.clearPrivateEpoch,
    };
  }
  if (identity.status === "signed-in" && runtime.status === "connected") {
    return {
      revoked: false,
      lockedByRevokedEvent: false,
      retained: false,
      reason: "connected",
      viewKey: resolveViewKey(snapshot, scope),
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
      lockedByRevokedEvent: state.lockedByRevokedEvent ?? false,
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
  scope?: NimiAppScope | null,
): { key: string; prefix: string } | null {
  const { identity, webView, runtime, issue } = snapshot;
  if (
    identity.status !== "signed-in" ||
    identity.signal.aborted ||
    snapshot.pendingRevocation ||
    isRevocationReasonCode(issue?.reasonCode) ||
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
    // Electron already has a separate, Home-managed storage profile.
    const key = resolveViewKey(snapshot, scope);
    return runtime.status === "connected" && key ? { key, prefix: "" } : null;
  }

  const id = identity.user?.accountId;
  const key = resolveViewKey(snapshot, scope);
  if (!webView || !id || !key) return null;
  return {
    key,
    prefix: `nextchat:${encodeURIComponent(id)}:`,
  };
}

export function resolveWorkspace(
  platform: "desktop" | "web",
  snapshot: NimiAppSessionSnapshot,
  lifecycle?: Pick<WorkspaceLifecycleState, "revoked" | "retained" | "reason">,
  scope?: NimiAppScope | null,
): WorkspaceBinding | null {
  if (
    snapshot.pendingRevocation ||
    isRevocationReasonCode(snapshot.issue?.reasonCode) ||
    lifecycle?.revoked
  ) {
    return null;
  }
  const admitted = admittedWorkspace(platform, snapshot, lifecycle, scope);
  if (admitted) {
    return {
      kind: "account",
      key: admitted.key,
      prefix: admitted.prefix,
    };
  }
  if (snapshot.identity.status === "checking") {
    return null;
  }
  return GUEST_WORKSPACE;
}

// Monotonic per-document fence for admitted authenticated accounts: once an
// account is admitted, switching to a different account or view binding forces
// a document reload rather than retargeting live stores across accounts.
let admittedOwner: { key: string; prefix: string } | null = null;
let activeOwner: WorkspaceBinding | null = null;

export function bindWorkspace(view: { key: string; prefix: string }) {
  admittedOwner ??= { key: view.key, prefix: view.prefix };
  const matches =
    admittedOwner.key === view.key && admittedOwner.prefix === view.prefix;
  if (matches) {
    activeOwner = { kind: "account", key: view.key, prefix: view.prefix };
  }
  return matches;
}

export function activateWorkspace(view: WorkspaceBinding | null): boolean {
  if (!view) {
    activeOwner = null;
    return true;
  }
  if (view.kind === "account") {
    return bindWorkspace(view);
  }
  activeOwner = view;
  return true;
}

export function activeWorkspace(): WorkspaceBinding | null {
  return activeOwner;
}

export function isGuestWorkspace(): boolean {
  return activeOwner?.kind === "guest";
}

export function storageKey(name: string) {
  return (activeOwner?.prefix ?? "") + name;
}
