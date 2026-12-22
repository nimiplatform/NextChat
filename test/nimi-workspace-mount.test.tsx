import { jest } from "@jest/globals";
import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiShellElement,
} from "@nimiplatform/app-shell";

const db = new Map<string, string>();
jest.unstable_mockModule("idb-keyval", () => ({
  get: (key: string) => Promise.resolve(db.get(key) ?? undefined),
  set: (key: string, value: string) => {
    db.set(key, value);
    return Promise.resolve();
  },
  del: (key: string) => {
    db.delete(key);
    return Promise.resolve();
  },
  delMany: (keys: string[]) => {
    keys.forEach((key) => db.delete(key));
    return Promise.resolve();
  },
}));

let mockShell: (HTMLElement & {
  ready: boolean;
  snapshot: NimiAppSessionSnapshot;
  scope: NimiAppScope | null;
  requireRuntime: jest.Mock;
  refreshSlot: jest.Mock;
  openCenter: jest.Mock;
  bootstrap: { carrier: string; accessMode: string };
}) | null = null;

jest.unstable_mockModule("@nimiplatform/app-shell", () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: "NIMI_CONNECTION_REQUIRED",
  getNimiShell: () => mockShell as unknown as NimiShellElement | null,
  waitForNimiShell: () =>
    mockShell
      ? Promise.resolve(mockShell as unknown as NimiShellElement)
      : new Promise<never>(() => {}),
}));

jest.unstable_mockModule("@/app/components/home", () => ({
  Home: () => <div data-testid="nextchat-home">NextChat Home</div>,
}));

const { act, render, waitFor } = await import("@testing-library/react");
const { Workspace } = await import("../app/nimi/mount");
const { useChatStore } = await import("../app/store/chat");
const { useMaskStore } = await import("../app/store/mask");
const { useSdStore } = await import("../app/store/sd");
const { useSyncStore } = await import("../app/store/sync");
const { UNFINISHED_INPUT } = await import("../app/constant");

const SIGNED_OUT_SNAPSHOT: NimiAppSessionSnapshot = {
  identity: { status: "signed-out" },
  runtime: { status: "disconnected" },
  busy: "none",
  issue: null,
  revoked: false,
  pendingRevocation: false,
  view: null,
  webView: null,
};

function createMockShell(
  snapshot: NimiAppSessionSnapshot,
  scope: NimiAppScope | null = null,
) {
  const el = document.createElement("div") as unknown as NonNullable<
    typeof mockShell
  >;
  el.ready = true;
  el.snapshot = snapshot;
  el.scope = scope;
  el.bootstrap = { carrier: "hosted-web", accessMode: "guest-preview" };
  el.requireRuntime = jest.fn();
  el.refreshSlot = jest.fn(async () => {});
  el.openCenter = jest.fn();
  return el;
}

beforeEach(() => {
  db.clear();
  localStorage.clear();
  mockShell = null;
});

test("a late mount stays closed while revoked and opens guest Home after clean sign-out", async () => {
  mockShell = createMockShell({ ...SIGNED_OUT_SNAPSHOT, revoked: true });
  const view = render(<Workspace platform="web" />);
  await act(async () => {});
  expect(view.queryByTestId("nextchat-home")).toBeNull();
  await act(async () => {
    mockShell!.snapshot = SIGNED_OUT_SNAPSHOT;
    mockShell!.dispatchEvent(new CustomEvent("nimi:state-change"));
  });
  await view.findByTestId("nextchat-home");
  view.unmount();
});

test("Workspace renders Home in guest mode, isolates & purges private stores on revoke/sign-out, and reloads on cross-account switch", async () => {
  mockShell = createMockShell(SIGNED_OUT_SNAPSHOT, null);
  const onReload = jest.fn();

  const { queryByTestId, unmount } = render(
    <Workspace platform="web" onReload={onReload} />,
  );

  // 1. Cold signed-out visit mounts Home immediately in Guest workspace (no blank main!).
  await waitFor(() => {
    expect(queryByTestId("nextchat-home")).not.toBeNull();
    expect(useChatStore.getState().sessions[0].id).toBe(
      "guest-example-session",
    );
  });

  // Guest creates a local mask and saves a draft.
  const guestMask = useMaskStore.getState().create({ name: "Guest Mask" });
  localStorage.setItem(
    UNFINISHED_INPUT("guest-example-session"),
    "Guest unfinished draft",
  );

  // 2. Account A signs in & connects -> cleanly switches to isolated Account A workspace without reload.
  const scopeA = {
    viewKey: "connection-1",
    signal: new AbortController().signal,
    features: { modelSettings: true },
    client: {
      integration: { listCatalog: async () => [] },
    },
  } as unknown as NimiAppScope;
  const accountASnapshot: NimiAppSessionSnapshot = {
    identity: {
      status: "signed-in",
      user: { accountId: "acct-A", displayName: "Alice" },
      viewKey: "identity-1",
      signal: new AbortController().signal,
    },
    runtime: { status: "connected", scope: scopeA },
    view: { viewKey: "web-1-1", scope: scopeA },
    webView: { viewKey: "web-1-1", scope: scopeA },
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  };
  await act(async () => {
    mockShell!.snapshot = accountASnapshot;
    mockShell!.scope = scopeA;
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:scope-change", {
        detail: {
          scope: scopeA,
          viewKey: "web-1-1",
          retained: false,
          reason: "connected",
        },
      }),
    );
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: accountASnapshot },
      }),
    );
  });

  await waitFor(() => {
    expect(queryByTestId("nextchat-home")).not.toBeNull();
    expect(useChatStore.getState().sessions[0].id).not.toBe(
      "guest-example-session",
    );
  });
  expect(useMaskStore.getState().get(guestMask.id)).toBeUndefined();
  expect(onReload).not.toHaveBeenCalled();

  // Populate private Account A data.
  const privateMask = useMaskStore
    .getState()
    .create({ name: "Alice Private Mask" });
  useSdStore.setState({
    draw: [{ id: "sd-alice", status: "success", img_data: "data:image/png;base64,BBB" }],
  });
  useSyncStore.setState({
    webdav: { endpoint: "https://dav.alice", username: "alice", password: "alice-password" },
  });

  // 2b. Manual disconnect -> nimi:state-change signed-out (WITHOUT runtime.reason)
  // purges private stores and returns cleanly to Guest workspace with Guest's saved mask & draft!
  const manualDisconnectSnapshot: NimiAppSessionSnapshot = {
    ...accountASnapshot,
    runtime: { status: "disconnected", reason: "manual-disconnect" },
    view: null,
    webView: null,
  };
  await act(async () => {
    mockShell!.snapshot = manualDisconnectSnapshot;
    mockShell!.scope = null;
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:scope-change", {
        detail: {
          scope: null,
          viewKey: null,
          retained: false,
          reason: "manual-disconnect",
        },
      }),
    );
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: manualDisconnectSnapshot },
      }),
    );
  });

  await waitFor(() => {
    expect(queryByTestId("nextchat-home")).not.toBeNull();
    expect(useMaskStore.getState().get(guestMask.id)?.name).toBe("Guest Mask");
  });
  expect(useMaskStore.getState().get(privateMask.id)).toBeUndefined();
  expect(useSdStore.getState().draw).toEqual([]);
  expect(useSyncStore.getState().webdav.password).toBe("");

  // Cross-tab signed-out arrives via nimi:state-change ONLY (no runtime.reason, viewKey already null).
  await act(async () => {
    mockShell!.snapshot = SIGNED_OUT_SNAPSHOT;
    mockShell!.scope = null;
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: SIGNED_OUT_SNAPSHOT },
      }),
    );
  });

  await waitFor(() => {
    expect(queryByTestId("nextchat-home")).not.toBeNull();
    expect(useMaskStore.getState().get(guestMask.id)?.name).toBe("Guest Mask");
  });
  expect(localStorage.getItem(UNFINISHED_INPUT("guest-example-session"))).toBe(
    "Guest unfinished draft",
  );

  // Re-admit Account A (same viewKey) and verify revocation + pendingRevocation lock.
  await act(async () => {
    mockShell!.snapshot = accountASnapshot;
    mockShell!.scope = scopeA;
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:scope-change", {
        detail: {
          scope: scopeA,
          viewKey: "web-1-1",
          retained: false,
          reason: "connected",
        },
      }),
    );
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: accountASnapshot },
      }),
    );
  });
  await waitFor(() => {
    expect(useMaskStore.getState().get(privateMask.id)?.name).toBe(
      "Alice Private Mask",
    );
  });

  // 3. Revoked + pendingRevocation: true -> Home unmounts and private stores purge immediately!
  const revokedPendingSnapshot: NimiAppSessionSnapshot = {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: true,
    pendingRevocation: true,
  };
  await act(async () => {
    mockShell!.snapshot = revokedPendingSnapshot;
    mockShell!.scope = null;
    mockShell!.dispatchEvent(new CustomEvent("nimi:revoked", { detail: {} }));
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: revokedPendingSnapshot },
      }),
    );
  });

  await waitFor(() => {
    expect(queryByTestId("nextchat-home")).toBeNull();
  });
  expect(useMaskStore.getState().get(privateMask.id)).toBeUndefined();
  expect(useSdStore.getState().draw).toEqual([]);
  expect(useSyncStore.getState().webdav.password).toBe("");

  // 4. Server revocation completes -> clean signed-out returns to Guest workspace with Guest's saved mask & draft!
  const cleanSignedOut: NimiAppSessionSnapshot = {
    identity: { status: "signed-out" },
    runtime: { status: "disconnected", reason: "signed-out" },
    view: null,
    webView: null,
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  };
  await act(async () => {
    mockShell!.snapshot = cleanSignedOut;
    mockShell!.scope = null;
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: cleanSignedOut },
      }),
    );
  });

  await waitFor(() => {
    expect(queryByTestId("nextchat-home")).not.toBeNull();
    expect(useMaskStore.getState().get(guestMask.id)?.name).toBe("Guest Mask");
  });
  expect(useMaskStore.getState().get(privateMask.id)).toBeUndefined();
  expect(localStorage.getItem(UNFINISHED_INPUT("guest-example-session"))).toBe(
    "Guest unfinished draft",
  );

  // 5. Cross-account switch to Account B triggers reload fence instead of retargeting live stores.
  const scopeB = {
    viewKey: "connection-2",
    signal: new AbortController().signal,
    features: { modelSettings: true },
    client: {
      integration: { listCatalog: async () => [] },
    },
  } as unknown as NimiAppScope;
  const accountBSnapshot: NimiAppSessionSnapshot = {
    identity: {
      status: "signed-in",
      user: { accountId: "acct-B", displayName: "Bob" },
      viewKey: "identity-2",
      signal: new AbortController().signal,
    },
    runtime: { status: "connected", scope: scopeB },
    view: { viewKey: "web-2-1", scope: scopeB },
    webView: { viewKey: "web-2-1", scope: scopeB },
    busy: "none",
    issue: null,
    revoked: false,
    pendingRevocation: false,
  };
  await act(async () => {
    mockShell!.snapshot = accountBSnapshot;
    mockShell!.scope = scopeB;
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:scope-change", {
        detail: {
          scope: scopeB,
          viewKey: "web-2-1",
          retained: false,
          reason: "connected",
        },
      }),
    );
    mockShell!.dispatchEvent(
      new CustomEvent("nimi:state-change", {
        detail: { snapshot: accountBSnapshot },
      }),
    );
  });

  await waitFor(() => {
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  unmount();
});
