import { jest } from "@jest/globals";
import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiRequireRuntimeResult,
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

// Stub markdown/svg/css-heavy subcomponents so Chat tests stay fast and deterministic.
jest.unstable_mockModule("@/app/components/markdown", () => ({
  Markdown: ({ content }: { content: string }) => <div>{content}</div>,
}));
jest.unstable_mockModule("@/app/components/realtime-chat", () => ({
  RealtimeChat: () => null,
}));
jest.unstable_mockModule("@/app/components/exporter", () => ({
  ExportMessageModal: () => null,
}));
jest.unstable_mockModule("@/app/components/emoji", () => ({
  Avatar: () => <span data-testid="avatar" />,
  AvatarPicker: () => null,
  getEmojiUrl: () => "",
}));
jest.unstable_mockModule("@/app/components/mask", () => ({
  ContextPrompts: () => null,
  MaskAvatar: () => <span data-testid="mask-avatar" />,
  MaskConfig: () => null,
}));
jest.unstable_mockModule("@/app/utils/audio", () => ({
  createTTSPlayer: () => ({
    init: jest.fn(),
    play: jest.fn(async () => {}),
    stop: jest.fn(),
  }),
}));

const svgModules = [
  "send-white",
  "brain",
  "rename",
  "share",
  "return",
  "copy",
  "speak",
  "speak-stop",
  "three-dots",
  "loading",
  "prompt",
  "mask",
  "max",
  "min",
  "reload",
  "break",
  "chat-settings",
  "clear",
  "pin",
  "confirm",
  "close",
  "cancel",
  "image",
  "light",
  "dark",
  "auto",
  "bottom",
  "pause",
  "plugin",
  "shortcutkey",
  "tool",
  "headphone",
  "nextchat-bot",
  "drag",
  "add",
  "delete",
  "edit",
  "eye",
  "github",
  "play",
  "discovery",
  "settings",
  "left",
  "right",
  "max-square",
  "reset",
];
for (const icon of svgModules) {
  jest.unstable_mockModule(`@/app/icons/${icon}.svg`, () => ({
    default: () => <svg data-testid={`icon-${icon}`} />,
  }));
}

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

const { fireEvent, render, screen, waitFor } = await import(
  "@testing-library/react"
);
const { MemoryRouter } = await import("react-router-dom");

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
  el.requireRuntime = jest.fn<() => NimiRequireRuntimeResult>(() => ({
    ok: false,
    reason: "signed-out",
    reasonCode: "NIMI_CONNECTION_REQUIRED",
    prompted: true,
    slotId: "main",
  }));
  el.refreshSlot = jest.fn(async () => {});
  el.openCenter = jest.fn();
  return el;
}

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

beforeAll(() => {
  // jsdom 20 lacks AbortSignal.prototype.throwIfAborted and AbortSignal.any
  if (typeof AbortSignal.prototype.throwIfAborted !== "function") {
    AbortSignal.prototype.throwIfAborted = function throwIfAborted() {
      if (this.aborted) {
        throw this.reason ?? new Error("Aborted");
      }
    };
  }
  if (typeof AbortSignal.any !== "function") {
    AbortSignal.any = (signals: Iterable<AbortSignal>) => {
      const controller = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          controller.abort(s.reason);
          break;
        }
        s.addEventListener("abort", () => controller.abort(s.reason), {
          once: true,
        });
      }
      return controller.signal;
    };
  }
});

beforeEach(() => {
  db.clear();
  localStorage.clear();
  mockShell = null;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
  Element.prototype.scrollIntoView = jest.fn();
  Element.prototype.scrollTo = jest.fn();
});

test("guest workspace isolates storage from accounts and purges all 6 private Zustand stores on sign-out/revoke", async () => {
  const { activateWorkspace, GUEST_WORKSPACE } = await import(
    "../app/nimi/workspace"
  );
  const { purgePersistedStores, rehydratePersistedStores } = await import(
    "../app/utils/store-registry"
  );

  expect(activateWorkspace(GUEST_WORKSPACE)).toBe(true);

  const { useChatStore } = await import("../app/store/chat");
  const { useMaskStore } = await import("../app/store/mask");
  const { SearchService, usePromptStore } = await import("../app/store/prompt");
  const { FunctionToolService, usePluginStore } = await import(
    "../app/store/plugin"
  );
  const { useSdStore } = await import("../app/store/sd");
  const { useSyncStore } = await import("../app/store/sync");
  const { UNFINISHED_INPUT } = await import("../app/constant");

  await rehydratePersistedStores();

  // Guest gets the seeded example session without signing in.
  expect(useChatStore.getState().sessions[0].id).toBe("guest-example-session");
  expect(
    useChatStore.getState().sessions[0].messages.length,
  ).toBeGreaterThanOrEqual(2);

  // Guest edits/creates a custom mask and saves a local unfinished draft.
  const guestMask = useMaskStore
    .getState()
    .create({ name: "Guest Role Template" });
  localStorage.setItem(
    UNFINISHED_INPUT("guest-example-session"),
    "Guest draft text",
  );

  // Switch to Account A: purge guest in-memory state, bind Account A, rehydrate.
  purgePersistedStores();
  expect(
    activateWorkspace({
      kind: "account",
      key: "web-1-1",
      prefix: "nextchat:acct-A:",
    }),
  ).toBe(true);
  await rehydratePersistedStores();

  // Guest data must NOT leak into Account A.
  expect(useChatStore.getState().sessions[0].id).not.toBe(
    "guest-example-session",
  );
  expect(useChatStore.getState().sessions[0].messages).toHaveLength(0);
  expect(useMaskStore.getState().get(guestMask.id)).toBeUndefined();
  expect(
    localStorage.getItem(UNFINISHED_INPUT("guest-example-session")),
  ).toBeNull();

  // Populate private data in all 6 Account A stores.
  useChatStore.setState((state) => ({
    sessions: [
      {
        ...state.sessions[0],
        topic: "Private Account A Chat",
        messages: [
          {
            id: "msg-a-1",
            role: "user",
            content: "Top secret account A prompt",
            date: "2026-01-01",
          },
        ],
      },
    ],
  }));
  const accountMask = useMaskStore
    .getState()
    .create({ name: "Account A Secret Mask" });
  const secretPromptTitle = "AcctA-ZXQ99-Confidential";
  usePromptStore.getState().add({
    id: "",
    title: secretPromptTitle,
    content: "Confidential instructions",
    createdAt: Date.now(),
  });
  expect(
    SearchService.search(secretPromptTitle).some(
      (item) => item.title === secretPromptTitle,
    ),
  ).toBe(true);

  usePluginStore.getState().create({
    id: "acct-a-plugin",
    title: "Account A Plugin",
    content:
      "openapi: 3.0.0\ninfo:\n  title: Secret\n  version: '1.0.0'\npaths: {}",
    authToken: "secret-token-A",
  });
  FunctionToolService.tools["acct-a-plugin"] = {
    api: {} as any,
    length: 0,
    tools: [],
    funcs: {},
  };
  useSdStore.setState({
    draw: [
      {
        id: "sd-a-1",
        status: "success",
        img_data: "data:image/png;base64,AAA",
      },
    ],
  });
  useSyncStore.setState({
    webdav: {
      endpoint: "https://dav.example",
      username: "acct-a",
      password: "secret-dav-password",
    },
    upstash: {
      endpoint: "https://upstash.example",
      username: "acct-a",
      apiKey: "secret-upstash-key",
    },
  });

  // Purge on sign-out / revoke wipes all 6 private stores & side caches immediately.
  purgePersistedStores();
  expect(useChatStore.getState().sessions[0].messages).toHaveLength(0);
  expect(useChatStore.getState().sessions[0].topic).not.toBe(
    "Private Account A Chat",
  );
  expect(useMaskStore.getState().masks).toEqual({});
  expect(useMaskStore.getState().get(accountMask.id)).toBeUndefined();
  expect(usePromptStore.getState().prompts).toEqual({});
  expect(
    SearchService.search(secretPromptTitle).some(
      (item) => item.title === secretPromptTitle,
    ),
  ).toBe(false);
  expect(usePluginStore.getState().plugins).toEqual({});
  expect(FunctionToolService.tools).toEqual({});
  expect(useSdStore.getState().draw).toEqual([]);
  expect(useSyncStore.getState().webdav.password).toBe("");
  expect(useSyncStore.getState().upstash.apiKey).toBe("");

  // Returning to Guest rehydrates Guest's saved mask & draft with zero Account A leakage.
  expect(activateWorkspace(GUEST_WORKSPACE)).toBe(true);
  await rehydratePersistedStores();
  expect(useChatStore.getState().sessions[0].id).toBe("guest-example-session");
  expect(useMaskStore.getState().get(guestMask.id)?.name).toBe(
    "Guest Role Template",
  );
  expect(useMaskStore.getState().get(accountMask.id)).toBeUndefined();
  expect(localStorage.getItem(UNFINISHED_INPUT("guest-example-session"))).toBe(
    "Guest draft text",
  );
  expect(useSdStore.getState().draw).toEqual([]);
  expect(useSyncStore.getState().webdav.password).toBe("");
});

test("Chat removes persistent .nextchat-model-status bar and gates Send & Retry on demand via requireSlotRuntime", async () => {
  mockShell = createMockShell(SIGNED_OUT_SNAPSHOT, null);

  const { activateWorkspace, GUEST_WORKSPACE } = await import(
    "../app/nimi/workspace"
  );
  const { purgePersistedStores, rehydratePersistedStores } = await import(
    "../app/utils/store-registry"
  );
  purgePersistedStores();
  activateWorkspace(GUEST_WORKSPACE);

  const { useChatStore } = await import("../app/store/chat");
  const { Chat } = await import("../app/components/chat");
  await rehydratePersistedStores();

  const { container, getByRole, unmount } = render(
    <MemoryRouter>
      <Chat />
    </MemoryRouter>,
  );

  // No permanent inline Nimi status bar when signed-out / disconnected / slot unconfigured.
  expect(container.querySelector(".nextchat-model-status")).toBeNull();

  // Guest example session messages are immediately visible.
  expect(useChatStore.getState().sessions[0].id).toBe("guest-example-session");
  const initialCount = useChatStore.getState().sessions[0].messages.length;
  expect(initialCount).toBe(2);

  // Send button is NOT disabled even while signed-out.
  const sendButton = getByRole("button", { name: /Send/i });
  expect(sendButton).not.toBeDisabled();

  // Typing a draft and clicking Send triggers requireRuntime({ slotId: 'main' }) on demand,
  // preserves the typed draft when cancelled/blocked, and appends zero error messages.
  const textarea = container.querySelector("#chat-input") as HTMLTextAreaElement;
  expect(textarea).toBeTruthy();
  fireEvent.input(textarea, {
    target: { value: "Keep this guest draft safe" },
  });
  fireEvent.click(sendButton);

  await waitFor(() => {
    expect(mockShell!.requireRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: "Chat",
        action: "ai",
        slotId: "main",
      }),
    );
  });

  // Draft preserved, no messages or red errors appended.
  expect(textarea.value).toBe("Keep this guest draft safe");
  expect(useChatStore.getState().sessions[0].messages).toHaveLength(
    initialCount,
  );
  expect(
    useChatStore.getState().sessions[0].messages.some((m) => m.isError),
  ).toBe(false);

  // Clicking Retry on an existing message also gates on demand via requireRuntime
  // and preserves existing messages when blocked/cancelled.
  mockShell!.requireRuntime.mockClear();
  const retryButtons = screen.getAllByText(/Retry/i);
  expect(retryButtons.length).toBeGreaterThan(0);
  fireEvent.click(retryButtons[0]);

  await waitFor(() => {
    expect(mockShell!.requireRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: "Retry message",
        action: "ai",
        slotId: "main",
      }),
    );
  });
  expect(useChatStore.getState().sessions[0].messages).toHaveLength(
    initialCount,
  );

  // When runtime + main slot ARE ready, Send dispatches the message cleanly.
  const execute = jest.fn(async () => ({
    output: {
      type: "text-generate",
      finishReason: "stop",
      items: [{ type: "text", text: "Connected reply" }],
    },
  }));
  const connectedScope = {
    viewKey: "connection-1",
    signal: new AbortController().signal,
    features: { modelSettings: true },
    client: {
      ai: { scenario: { execute } },
    },
  } as unknown as NimiAppScope;
  mockShell!.scope = connectedScope;
  mockShell!.requireRuntime.mockReturnValue({
    ok: true,
    scope: connectedScope,
  });

  fireEvent.click(sendButton);

  await waitFor(() => {
    expect(execute).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().sessions[0].messages).toHaveLength(
      initialCount + 2,
    );
  });
  expect(textarea.value).toBe("");

  unmount();
});
