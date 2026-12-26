import { jest } from "@jest/globals";
import type { NimiAppSessionSnapshot } from "@nimiplatform/app-shell";

const session = (id: string, viewKey = "web-1"): NimiAppSessionSnapshot => ({
  identity: {
    status: "signed-in", user: { accountId: id, displayName: "Sam" },
    viewKey: "identity-1", signal: new AbortController().signal,
  },
  runtime: { status: "recovering" },
  view: { viewKey, scope: null },
  webView: { viewKey, scope: null }, busy: "none", issue: null, revoked: false, pendingRevocation: false,
});

beforeEach(() => {
  jest.resetModules();
  localStorage.clear();
});

it("retains an admitted Web view on suspension but fences a new user or binding", async () => {
  const { admittedWorkspace, bindWorkspace } = await import("../app/nimi/workspace");
  const first = session("A");
  const retained = admittedWorkspace("web", first)!;
  expect(bindWorkspace(retained)).toBe(true);
  expect(bindWorkspace(admittedWorkspace("web", { ...first, runtime: { status: "disconnected" } })!)).toBe(true);
  expect(admittedWorkspace("web", { ...first, view: null })).toBeNull();
  expect(admittedWorkspace("web", { ...first, revoked: true })).toBeNull();
  expect(admittedWorkspace("web", session(""))).toBeNull();
  expect(bindWorkspace(admittedWorkspace("web", session("B"))!)).toBe(false);
  expect(bindWorkspace(admittedWorkspace("web", session("A", "web-2"))!)).toBe(false);
});

it("isolates browser history and unfinished drafts without adopting unowned records", async () => {
  const db = new Map<string, string>();
  jest.unstable_mockModule("idb-keyval", () => ({
    get: (key: string) => db.get(key),
    set: (key: string, value: string) => db.set(key, value),
    del: (key: string) => db.delete(key),
    delMany: (keys: string[]) => keys.forEach(key => db.delete(key)),
  }));
  jest.unstable_mockModule("@/app/utils", () => ({ safeLocalStorage: () => localStorage }));
  async function visit(id: string) {
    jest.resetModules();
    const { admittedWorkspace, bindWorkspace } = await import("../app/nimi/workspace");
    expect(bindWorkspace(admittedWorkspace("web", session(id))!)).toBe(true);
    const { indexedDBStorage: storage } = await import("../app/utils/indexedDB-storage");
    const { UNFINISHED_INPUT, StoreKey } = await import("../app/constant");
    return { storage, chat: StoreKey.Chat, key: UNFINISHED_INPUT("same-id") };
  }
  const a = await visit("A");
  const value = JSON.stringify({ state: { _hasHydrated: true, text: "A" } });
  db.set(a.chat, "unowned");
  expect(await a.storage.getItem(a.chat)).toBeNull();
  await a.storage.setItem(a.chat, value);
  localStorage.setItem(a.key, "draft A");

  const b = await visit("B");
  expect(await b.storage.getItem(b.chat)).toBeNull();
  expect(localStorage.getItem(b.key)).toBeNull();
  await b.storage.clear();
  const back = await visit("A");
  expect(await back.storage.getItem(back.chat)).toEqual(value);
  expect(localStorage.getItem(back.key)).toBe("draft A");
  expect(db.get(a.chat)).toBe("unowned");
});

it("handles retained/reason transitions, explicit signed-out clearing revocation, and manual disconnect", async () => {
  const {
    admittedWorkspace,
    applyRevoked,
    applyScopeChange,
    applySnapshotLifecycle,
    INITIAL_WORKSPACE_LIFECYCLE,
  } = await import("../app/nimi/workspace");

  const connectedSnapshot = (id: string, viewKey = "web-1"): NimiAppSessionSnapshot => {
    const scope = {
      client: {} as any,
      features: {} as any,
      signal: new AbortController().signal,
      viewKey: "conn-1",
    };
    return {
      ...session(id, viewKey),
      runtime: { status: "connected", scope },
      view: { viewKey, scope },
      webView: { viewKey, scope },
    };
  };

  // 1. Transient disconnect (retained: true) preserves workspace and does not clear private caches.
  let state = applyScopeChange(INITIAL_WORKSPACE_LIFECYCLE, {
    scope: {} as any,
    viewKey: "web-1",
    retained: false,
    reason: "connected",
  });
  const baseEpoch = state.clearPrivateEpoch;
  state = applyScopeChange(state, {
    scope: null,
    viewKey: "web-1",
    retained: true,
    reason: "transient-disconnect",
  });
  expect(state.retained).toBe(true);
  expect(state.revoked).toBe(false);
  expect(state.clearPrivateEpoch).toBe(baseEpoch);
  expect(admittedWorkspace("web", session("A", "web-1"), state)).toEqual({
    key: "web-1",
    prefix: "nextchat:A:",
  });

  // 2. Manual disconnect (retained: false / runtime.reason === 'manual-disconnect') drops admission and clears caches.
  const manualState = applyScopeChange(state, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: "manual-disconnect",
  });
  expect(manualState.retained).toBe(false);
  expect(manualState.clearPrivateEpoch).toBe(baseEpoch + 1);
  expect(
    admittedWorkspace(
      "web",
      {
        ...session("A", "web-1"),
        runtime: { status: "disconnected", reason: "manual-disconnect" },
      },
      manualState,
    ),
  ).toBeNull();

  // 3. Revocation (source paused / nimi:revoked) blocks admission even when pendingRevocation is false.
  const revokedState = applyRevoked(state);
  expect(revokedState.revoked).toBe(true);
  expect(revokedState.clearPrivateEpoch).toBe(baseEpoch + 1);
  expect(admittedWorkspace("web", connectedSnapshot("A", "web-1"), revokedState)).toBeNull();
  expect(
    admittedWorkspace("web", {
      ...connectedSnapshot("A", "web-1"),
      revoked: true,
      issue: {
        area: "runtime",
        message: "Paused",
        reasonCode: "RUNTIME_CLIENT_SOURCE_PAUSED",
      },
    }),
  ).toBeNull();

  // 4. Revocation takes precedence over a signed-out reason.
  const failedServerSignOut = applySnapshotLifecycle(revokedState, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: true,
    pendingRevocation: true,
  });
  expect(failedServerSignOut.revoked).toBe(true);
  expect(failedServerSignOut.reason).toBe("revoked");

  const staleRevocationReasonSignOut = applySnapshotLifecycle(revokedState, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: {
      area: "runtime",
      message: "Paused",
      reasonCode: "RUNTIME_CLIENT_SOURCE_PAUSED",
    },
    revoked: true,
    pendingRevocation: false,
  });
  expect(staleRevocationReasonSignOut.revoked).toBe(true);
  expect(staleRevocationReasonSignOut.reason).toBe("revoked");

  const signedOutFromScope = applyScopeChange(revokedState, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: "signed-out",
  });
  expect(signedOutFromScope.revoked).toBe(false);
  expect(signedOutFromScope.retained).toBe(false);
  expect(signedOutFromScope.reason).toBe("signed-out");
  expect(signedOutFromScope.clearPrivateEpoch).toBe(revokedState.clearPrivateEpoch + 1);

  const signedOutFromSnapshot = applySnapshotLifecycle(revokedState, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  });
  expect(signedOutFromSnapshot.revoked).toBe(false);
  expect(signedOutFromSnapshot.reason).toBe("signed-out");
  expect(signedOutFromSnapshot.clearPrivateEpoch).toBe(revokedState.clearPrivateEpoch + 1);

  // 5. After explicit sign-out clears revocation, a fresh connected session admits cleanly.
  const reconnected = applyScopeChange(signedOutFromScope, {
    scope: {} as any,
    viewKey: "web-2",
    retained: false,
    reason: "connected",
  });
  expect(reconnected.revoked).toBe(false);
  expect(admittedWorkspace("web", connectedSnapshot("A", "web-2"), reconnected)).toEqual({
    key: "web-2",
    prefix: "nextchat:A:",
  });
});

it("keeps Desktop webView === null viewKey consistent across nimi:scope-change and nimi:state-change", async () => {
  const {
    admittedWorkspace,
    applyScopeChange,
    applySnapshotLifecycle,
    INITIAL_WORKSPACE_LIFECYCLE,
    resolveWorkspace,
  } = await import("../app/nimi/workspace");

  const scope = {
    client: {} as any,
    features: {} as any,
    signal: new AbortController().signal,
    viewKey: "connection-1",
  };
  const desktopSnapshot: NimiAppSessionSnapshot = {
    identity: {
      status: "signed-in",
      user: { displayName: "Sam" },
      viewKey: "identity-1",
      signal: new AbortController().signal,
    },
    runtime: {
      status: "connected",
      scope,
    },
    view: { viewKey: scope.viewKey, scope },
    webView: null,
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  };


  const afterScopeChange = applyScopeChange(
    INITIAL_WORKSPACE_LIFECYCLE,
    {
      scope,
      viewKey: "connection-1",
      retained: false,
      reason: "connected",
    },
    desktopSnapshot,
  );
  expect(afterScopeChange.viewKey).toBe("connection-1");

  // Same-tick nimi:state-change must NOT overwrite "connection-1" with identity.viewKey ("identity-1").
  const afterStateChange = applySnapshotLifecycle(afterScopeChange, desktopSnapshot);
  expect(afterStateChange.viewKey).toBe("connection-1");
  expect(admittedWorkspace("desktop", desktopSnapshot, afterStateChange)).toBeNull();
  expect(resolveWorkspace("desktop", desktopSnapshot, afterStateChange)).toBeNull();
  const prefix = "nextchat-desktop:example:";
  expect(admittedWorkspace("desktop", desktopSnapshot, afterStateChange, prefix)).toEqual({
    key: "connection-1",
    prefix,
  });
  expect(resolveWorkspace("desktop", desktopSnapshot, afterStateChange, prefix)).toEqual({
    kind: "account",
    key: "connection-1",
    prefix,
  });
});

it("preserves Hosted Web view.viewKey ('web-1-1') across scope.viewKey ('connection-1' -> 'connection-2') reconnects", async () => {
  const {
    admittedWorkspace,
    applyScopeChange,
    applySnapshotLifecycle,
    bindWorkspace,
    INITIAL_WORKSPACE_LIFECYCLE,
  } = await import("../app/nimi/workspace");

  const identitySignal = new AbortController().signal;
  const scope1 = {
    client: {} as any,
    features: {} as any,
    signal: new AbortController().signal,
    viewKey: "connection-1",
  };
  const scope2 = {
    client: {} as any,
    features: {} as any,
    signal: new AbortController().signal,
    viewKey: "connection-2",
  };

  const snap1: NimiAppSessionSnapshot = {
    identity: {
      status: "signed-in",
      user: { accountId: "acct-1", displayName: "Sam" },
      viewKey: "identity-1",
      signal: identitySignal,
    },
    runtime: { status: "connected", scope: scope1 },
    view: { viewKey: "web-1-1", scope: scope1 },
    webView: { viewKey: "web-1-1", scope: scope1 },
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  };

  let lifecycle = applyScopeChange(
    INITIAL_WORKSPACE_LIFECYCLE,
    { scope: scope1, viewKey: "web-1-1", retained: false, reason: "connected" },
    snap1,
  );
  lifecycle = applySnapshotLifecycle(lifecycle, snap1);
  expect(lifecycle.viewKey).toBe("web-1-1");
  const firstView = admittedWorkspace("web", snap1, lifecycle)!;
  expect(firstView).toEqual({ key: "web-1-1", prefix: "nextchat:acct-1:" });
  expect(bindWorkspace(firstView)).toBe(true);

  // Transient disconnect retains web-1-1 without bumping clearPrivateEpoch.
  const recoveringSnap: NimiAppSessionSnapshot = {
    ...snap1,
    runtime: { status: "recovering" },
    view: { viewKey: "web-1-1", scope: null },
    webView: { viewKey: "web-1-1", scope: null },
  };
  lifecycle = applyScopeChange(
    lifecycle,
    { scope: null, viewKey: "web-1-1", retained: true, reason: "transient-disconnect" },
    recoveringSnap,
  );
  lifecycle = applySnapshotLifecycle(lifecycle, recoveringSnap);
  expect(lifecycle.viewKey).toBe("web-1-1");
  expect(lifecycle.retained).toBe(true);
  expect(lifecycle.clearPrivateEpoch).toBe(0);

  // Reconnect with new connection-2 still resolves to web-1-1 and reuses bound workspace without reload.
  const snap2: NimiAppSessionSnapshot = {
    ...snap1,
    runtime: { status: "connected", scope: scope2 },
    view: { viewKey: "web-1-1", scope: scope2 },
    webView: { viewKey: "web-1-1", scope: scope2 },
  };
  lifecycle = applyScopeChange(
    lifecycle,
    { scope: scope2, viewKey: "web-1-1", retained: false, reason: "connected" },
    snap2,
  );
  lifecycle = applySnapshotLifecycle(lifecycle, snap2);
  expect(lifecycle.viewKey).toBe("web-1-1");
  const secondView = admittedWorkspace("web", snap2, lifecycle)!;
  expect(secondView).toEqual({ key: "web-1-1", prefix: "nextchat:acct-1:" });
  expect(bindWorkspace(secondView)).toBe(true);
});

it("handles manual-disconnect -> nimi:state-change signed-out (with and without runtime.reason) and pendingRevocation lock", async () => {
  const {
    applyRevoked,
    applyScopeChange,
    applySnapshotLifecycle,
    GUEST_WORKSPACE,
    INITIAL_WORKSPACE_LIFECYCLE,
    resolveWorkspace,
  } = await import("../app/nimi/workspace");

  const connected = applyScopeChange(INITIAL_WORKSPACE_LIFECYCLE, {
    scope: { viewKey: "connection-1" } as any,
    viewKey: "web-1-1",
    retained: false,
    reason: "connected",
  });
  const manual = applyScopeChange(connected, {
    scope: null,
    viewKey: null,
    retained: false,
    reason: "manual-disconnect",
  });
  expect(manual.reason).toBe("manual-disconnect");
  expect(manual.viewKey).toBeNull();

  // Case A: nimi:state-change signed-out WITH explicit runtime.reason.
  const signedOutWithReason = applySnapshotLifecycle(manual, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  });
  expect(signedOutWithReason.reason).toBe("signed-out");
  expect(signedOutWithReason.revoked).toBe(false);
  expect(signedOutWithReason.clearPrivateEpoch).toBe(manual.clearPrivateEpoch + 1);

  // Case B: nimi:state-change signed-out WITHOUT runtime.reason (e.g., cross-tab sign-out after manual-disconnect).
  const signedOutWithoutReason = applySnapshotLifecycle(manual, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  });
  expect(signedOutWithoutReason.reason).toBe("signed-out");
  expect(signedOutWithoutReason.revoked).toBe(false);
  expect(signedOutWithoutReason.clearPrivateEpoch).toBe(manual.clearPrivateEpoch + 1);
  expect(
    resolveWorkspace(
      "web",
      {
        identity: { status: "signed-out" },
        runtime: { status: "disconnected" },
        view: null,
        webView: null,
        busy: "none",
        issue: null,
        revoked: false,
        pendingRevocation: false,
      },
      signedOutWithoutReason,
    ),
  ).toEqual(GUEST_WORKSPACE);

  // Case C: revoked -> pendingRevocation: true + runtime.reason: 'signed-out' stays locked until pendingRevocation clears.
  const lockedPending = applySnapshotLifecycle(connected, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: true,
    pendingRevocation: true,
  });
  expect(lockedPending.revoked).toBe(true);
  expect(lockedPending.reason).toBe("revoked");
  expect(
    resolveWorkspace(
      "web",
      {
        identity: { status: "signed-out" },
        runtime: { status: "disconnected", reason: "signed-out" },
        view: null,
        webView: null,
        busy: "none",
        issue: null,
        revoked: true,
        pendingRevocation: true,
      },
      lockedPending,
    ),
  ).toBeNull();

  // Case D: unexpected cross-tab sign-out (nimi:revoked + same-tick nimi:state-change signed-out without runtime.reason)
  // stays locked until explicit sign-out clears it.
  const unexpectedRevoked = applyRevoked(connected);
  const sameTickState = applySnapshotLifecycle(unexpectedRevoked, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: true,
    pendingRevocation: false,
  });
  expect(sameTickState.revoked).toBe(true);
  expect(sameTickState.reason).toBe("revoked");
  const clearedAfterExplicitSignOut = applySnapshotLifecycle(sameTickState, {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  });
  expect(clearedAfterExplicitSignOut.revoked).toBe(false);
  expect(clearedAfterExplicitSignOut.reason).toBe("signed-out");
});
