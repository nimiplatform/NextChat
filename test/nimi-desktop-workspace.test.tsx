import { jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { locks } from "node:worker_threads";
import { createNimiAppRuntimeStorageClient } from "@nimiplatform/sdk/app";
import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
} from "@nimiplatform/app-shell";

// next/jest maps all SVG imports to one file mock, while Vite renders components.
jest.unstable_mockModule("@/app/icons/close.svg", () => ({
  default: () => null,
}));
const db = new Map<string, string>();
const read = jest.fn(async (key: string) => db.get(key));
const write = jest.fn(async (key: string, value: string) => {
  db.set(key, value);
});
const clear = jest.fn(async (keys: string[]) =>
  keys.forEach((key) => db.delete(key)),
);
jest.unstable_mockModule("idb-keyval", () => ({
  get: read,
  set: write,
  del: async (key: string) => db.delete(key),
  delMany: clear,
}));
jest.unstable_mockModule("@/app/components/home", () => ({
  Home: () => <div data-testid="home" />,
}));
const shell = Object.assign(document.createElement("div"), {
  ready: true,
  bootstrap: { carrier: "native" },
  snapshot: {} as NimiAppSessionSnapshot,
});
jest.unstable_mockModule("@nimiplatform/app-shell", () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: "NIMI_CONNECTION_REQUIRED",
  getNimiShell: () => shell,
  waitForNimiShell: async () => shell,
}));
Object.defineProperty(crypto, "randomUUID", { value: randomUUID });
Object.defineProperty(navigator, "locks", { value: locks });

const missing = { reasonCode: "APP_STORAGE_ENTRY_NOT_FOUND" };
function owner() {
  const files = new Map<string, unknown>();
  return {
    files,
    removeJson: jest.fn(async () => {
      throw new Error("Unexpected removal");
    }),
    readJson: jest.fn(async (path: string) => {
      if (!files.has(path)) throw missing;
      const value = files.get(path);
      return { value, sizeBytes: JSON.stringify(value).length };
    }),
    writeJson: jest.fn(async (path: string, value: unknown) => {
      files.set(path, value);
      return { value, sizeBytes: JSON.stringify(value).length };
    }),
  };
}
function connected(storage: ReturnType<typeof owner>): NimiAppSessionSnapshot {
  const scope = {
    viewKey: "connection-1",
    signal: new AbortController().signal,
    client: { storage: createNimiAppRuntimeStorageClient(storage) },
  } as unknown as NimiAppScope;
  return {
    identity: {
      status: "signed-in",
      user: null,
      signal: new AbortController().signal,
      viewKey: "identity-1",
    },
    runtime: { status: "connected", scope },
    busy: "none",
    revoked: false,
    pendingRevocation: false,
    issue: null,
    view: { viewKey: scope.viewKey, scope },
    webView: null,
  };
}

// A new document resets the monotonic binding but keeps the same Electron profile.
async function visit(
  snapshot: NimiAppSessionSnapshot,
  platform: "desktop" | "web" = "desktop",
) {
  jest.resetModules();
  shell.snapshot = snapshot;
  shell.bootstrap.carrier = platform === "web" ? "hosted-web" : "native";
  const { act, render, waitFor } = await import("@testing-library/react/pure");
  const { Workspace } = await import("../app/nimi/mount");
  const { useChatStore } = await import("../app/store/chat");
  const { UNFINISHED_INPUT } = await import("../app/constant");
  const onReload = jest.fn();
  const result = render(<Workspace platform={platform} onReload={onReload} />);
  async function change(next: NimiAppSessionSnapshot) {
    await act(async () => {
      shell.snapshot = next;
      shell.dispatchEvent(new CustomEvent("nimi:state-change"));
    });
  }
  return {
    ...result,
    change,
    act,
    waitFor,
    onReload,
    store: useChatStore,
    draft: () => UNFINISHED_INPUT("same"),
  };
}
beforeEach(() => {
  document.body.replaceChildren();
  db.clear();
  read.mockReset().mockImplementation(async (key) => db.get(key));
  clear.mockClear();
  localStorage.clear();
});

test("two signed-in desktop users with null user and identical view keys never share history or drafts across reloads", async () => {
  const alice = owner(),
    bob = owner();
  const a = await visit(connected(alice));
  await a.findByTestId("home");
  a.store.getState().setLastInput("private A");
  a.store
    .getState()
    .updateTargetSession(a.store.getState().sessions[0], (session) => {
      session.topic = "private topic A";
    });
  localStorage.setItem(a.draft(), "draft A");
  a.unmount();
  const b = await visit(connected(bob));
  await b.findByTestId("home");
  expect([
    b.store.getState().lastInput,
    localStorage.getItem(b.draft()),
  ]).toEqual(["", null]);
  expect(b.store.getState().sessions[0].topic).not.toBe("private topic A");
  b.store.getState().setLastInput("private B");
  localStorage.setItem(b.draft(), "draft B");
  b.unmount();
  const back = await visit(connected(alice));
  await back.findByTestId("home");
  expect(back.store.getState().lastInput).toBe("private A");
  expect(back.store.getState().sessions[0].topic).toBe("private topic A");
  expect(localStorage.getItem(back.draft())).toBe("draft A");
  expect(alice.writeJson).toHaveBeenCalledTimes(1);
  expect(bob.writeJson).toHaveBeenCalledTimes(1);
  back.unmount();
});

test("old profile keys stay untouched through first sign-in and guest access", async () => {
  db.set("chat-next-web-store", "unowned");
  localStorage.setItem("unfinished-input-same", "unowned");
  const a = await visit(connected(owner()));
  await a.findByTestId("home");
  expect(read).not.toHaveBeenCalledWith("chat-next-web-store");
  expect(localStorage.getItem(a.draft())).toBeNull();
  await a.change({
    ...shell.snapshot,
    identity: { status: "signed-out" },
    runtime: { status: "disconnected" },
    view: null,
  });
  await a.findByTestId("home");
  expect(a.draft()).toBe("nextchat-guest:unfinished-input-same");
  expect(db.get("chat-next-web-store")).toBe("unowned");
  expect(localStorage.getItem("unfinished-input-same")).toBe("unowned");
  a.unmount();
});

test("retained disconnect keeps the same view, revocation closes it, and a new owner reloads", async () => {
  const alice = owner();
  const live = connected(alice);
  const a = await visit(live);
  const home = await a.findByTestId("home");
  a.store.getState().setLastInput("private A");
  const draft = a.draft();
  localStorage.setItem(draft, "private draft");
  read.mockClear();
  await a.change({
    ...live,
    runtime: { status: "recovering" },
    view: { viewKey: live.view!.viewKey, scope: null },
  });
  expect(a.getByTestId("home")).toBe(home);
  expect(a.store.getState().lastInput).toBe("private A");
  expect(a.draft()).toBe(draft);
  await a.change(live);
  expect(a.getByTestId("home")).toBe(home);
  expect(read).not.toHaveBeenCalled();
  await a.change({ ...live, revoked: true, pendingRevocation: true });
  expect(a.queryByTestId("home")).toBeNull();
  expect(a.store.getState().lastInput).toBe("");
  expect(localStorage.getItem(draft)).toBe("private draft");
  await a.change(connected(owner()));
  await a.waitFor(() => expect(a.onReload).toHaveBeenCalledTimes(1));
  expect(a.queryByTestId("home")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  a.unmount();
});

test("a stale lookup cannot create a marker after a switch or expose a private view during guest access", async () => {
  const pending = Promise.withResolvers<never>();
  const alice = owner();
  alice.readJson.mockReturnValueOnce(pending.promise);
  const a = await visit(connected(alice));
  await a.waitFor(() => expect(alice.readJson).toHaveBeenCalledTimes(1));
  expect(a.queryByTestId("home")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  await a.change({
    ...shell.snapshot,
    view: null,
    identity: { status: "signed-out" },
    runtime: { status: "disconnected" },
  });
  await a.findByTestId("home");
  await a.act(async () => pending.reject(missing));
  expect(alice.writeJson).not.toHaveBeenCalled();
  expect(a.draft()).toMatch(/^nextchat-guest:/);
  expect(
    read.mock.calls.every(([key]) => key.startsWith("nextchat-guest:")),
  ).toBe(true);
  const bob = owner();
  await a.change(connected(bob));
  await a.findByTestId("home");
  expect(a.draft()).toMatch(/^nextchat-desktop:/);
  expect(a.onReload).not.toHaveBeenCalled();
  a.unmount();
});

test("unavailable, invalid and failed first writes stay closed until a successful explicit retry", async () => {
  const alice = owner();
  alice.readJson
    .mockRejectedValueOnce({
      reasonCode: "APP_STORAGE_UNAVAILABLE",
      grpcCode: 5,
    })
    .mockResolvedValueOnce({ value: "invalid", sizeBytes: 9 });
  alice.writeJson.mockRejectedValueOnce({
    reasonCode: "APP_STORAGE_QUOTA_EXCEEDED",
  });
  const a = await visit(connected(alice));
  for (const writes of [0, 0, 1]) {
    const button = await a.findByRole("button", { name: "Retry" });
    expect(a.queryByTestId("home")).toBeNull();
    expect(alice.writeJson).toHaveBeenCalledTimes(writes);
    expect(read).not.toHaveBeenCalled();
    await a.act(async () => button.click());
  }
  await a.findByTestId("home");
  expect(alice.writeJson).toHaveBeenCalledTimes(2);
  expect(a.draft()).toMatch(/^nextchat-desktop:/);
  a.unmount();
});

test("late first-write completion after an account switch cannot bind the old owner", async () => {
  const pending = Promise.withResolvers<{ value: string; sizeBytes: number }>();
  const alice = owner(),
    bob = owner();
  alice.writeJson.mockReturnValueOnce(pending.promise);
  const a = await visit(connected(alice));
  await a.waitFor(() => expect(alice.writeJson).toHaveBeenCalledTimes(1));
  await a.change(connected(bob));
  expect(a.queryByTestId("home")).toBeNull();
  await a.act(async () =>
    pending.resolve({ value: randomUUID(), sizeBytes: 38 }),
  );
  await a.findByTestId("home");
  const id = bob.writeJson.mock.calls[0][1];
  expect(a.draft()).toBe(`nextchat-desktop:${id}:unfinished-input-same`);
  expect(
    read.mock.calls.every(([key]) => key.startsWith(`nextchat-desktop:${id}:`)),
  ).toBe(true);
  expect(a.onReload).not.toHaveBeenCalled();
  a.unmount();
});

test("a late private read cannot rehydrate revoked stores or get written into guest history", async () => {
  const pending = Promise.withResolvers<string>();
  read.mockImplementation(async (key) =>
    key.endsWith(":chat-next-web-store") && key.startsWith("nextchat-desktop:")
      ? pending.promise
      : db.get(key),
  );
  const live = connected(owner());
  const a = await visit(live);
  await a.waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.stringMatching(/:chat-next-web-store$/),
    ),
  );
  await a.change({ ...live, revoked: true });
  await a.act(async () =>
    pending.resolve(
      JSON.stringify({
        version: 3.3,
        state: { lastInput: "late private data", _hasHydrated: true },
      }),
    ),
  );
  expect(a.queryByTestId("home")).toBeNull();
  expect(a.store.getState().lastInput).toBe("");
  await a.change({
    ...live,
    view: null,
    identity: { status: "signed-out" },
    runtime: { status: "disconnected" },
  });
  await a.findByTestId("home");
  expect(a.store.getState().lastInput).toBe("");
  expect(db.get("nextchat-guest:chat-next-web-store")).not.toContain(
    "late private data",
  );
  a.unmount();
});

test("an account clear already in progress cannot erase a guest draft after sign-out", async () => {
  const pending = Promise.withResolvers<void>();
  clear.mockReturnValueOnce(pending.promise);
  const a = await visit(connected(owner()));
  await a.findByTestId("home");
  const oldKey = a.draft().replace(/same$/, a.store.getState().sessions[0].id);
  localStorage.setItem(oldKey, "private");
  const clearing = a.store.getState().clearAllData();
  await a.change({
    ...shell.snapshot,
    view: null,
    identity: { status: "signed-out" },
    runtime: { status: "disconnected" },
  });
  await a.findByTestId("home");
  const guestKey = a
    .draft()
    .replace(/same$/, a.store.getState().sessions[0].id);
  localStorage.setItem(guestKey, "guest");
  pending.resolve();
  await clearing;
  expect(localStorage.getItem(oldKey)).toBeNull();
  expect(localStorage.getItem(guestKey)).toBe("guest");
  a.unmount();
});

const guest: NimiAppSessionSnapshot = {
  identity: { status: "signed-out" },
  runtime: { status: "disconnected" },
  view: null,
  webView: null,
  revoked: false,
  pendingRevocation: false,
  busy: "none",
  issue: null,
};

test.each([true, false])(
  "workspace switch removes the undo action without restoring old chats (guest first %s)",
  async (guestFirst) => {
    const live = connected(owner());
    const view = await visit(guestFirst ? guest : live);
    await view.findByTestId("home");
    const { default: locale } = await import("../app/locales");
    const old = view.store.getState().sessions[0];
    old.topic = "source only";
    await view.act(async () => view.store.getState().deleteSession(0));
    const undo = view.getByText(locale.Home.Revert);
    await view.change(guestFirst ? live : guest);
    await view.findByTestId("home");
    await view.act(async () => undo.click());
    expect(view.store.getState().sessions[0].topic).not.toBe("source only");
    expect(undo.isConnected).toBe(false);
    expect(document.body).not.toHaveTextContent(locale.Home.DeleteToast);
    const currentKey = view
      .draft()
      .replace(/unfinished-input-same$/, "chat-next-web-store");
    expect(db.get(currentKey)).not.toContain("source only");
    view.unmount();
  },
);

test("workspace still allows ordinary undo, prompt edits and confirmation", async () => {
  const view = await visit(connected(owner()));
  await view.findByTestId("home");
  const { default: locale } = await import("../app/locales");
  const { showPrompt, showConfirm } = await import("../app/components/ui-lib");
  const old = view.store.getState().sessions[0].id;
  await view.act(async () => view.store.getState().deleteSession(0));
  await view.act(async () => view.getByText(locale.Home.Revert).click());
  expect(view.store.getState().sessions[0].id).toBe(old);
  let prompt!: Promise<unknown>, confirm!: Promise<boolean>;
  await view.act(async () => {
    prompt = showPrompt("edit", "same owner");
  });
  await view.act(async () => view.getByText(locale.UI.Confirm).click());
  await expect(prompt).resolves.toBe("same owner");
  await view.act(async () => {
    confirm = showConfirm("approve");
  });
  await view.act(async () =>
    view.getAllByText(locale.UI.Confirm).at(-1)!.click(),
  );
  await expect(confirm).resolves.toBe(true);
  view.unmount();
});

test("workspace revocation dismisses private text and cancels settings clear and message edits", async () => {
  const live = connected(owner());
  const view = await visit(live);
  await view.findByTestId("home");
  const { showModal, showPrompt, showConfirm } =
    await import("../app/components/ui-lib");
  const { default: locale } = await import("../app/locales");
  const onClose = jest.fn();
  let prompt!: Promise<unknown>, confirm!: Promise<boolean>;
  await view.act(async () => {
    showModal({ title: "private preview", onClose });
    prompt = showPrompt("edit", "private original");
    confirm = showConfirm(locale.Settings.Danger.Clear.Confirm);
  });
  const oldButtons = view.getAllByText(locale.UI.Confirm);
  expect(view.getByDisplayValue("private original")).toBeInTheDocument();
  await view.change({ ...live, revoked: true });
  expect(view.queryByDisplayValue("private original")).toBeNull();
  expect(view.queryByText("private preview")).toBeNull();
  expect(view.queryByText(locale.Settings.Danger.Clear.Confirm)).toBeNull();
  await view.change(guest);
  await view.findByTestId("home");
  await view.act(async () => oldButtons.forEach((button) => button.click()));
  await expect(confirm).resolves.toBe(false);
  await expect(prompt).resolves.toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  view.unmount();
});

test("workspace read failures cannot overwrite history before an explicit retry", async () => {
  const account = owner();
  const marker = randomUUID();
  account.files.set("nextchat/workspace.json", marker);
  const key = "nextchat-desktop:" + marker + ":chat-next-web-store";
  const saved = JSON.stringify({
    version: 3.3,
    state: { lastInput: "saved text", _hasHydrated: true },
  });
  db.set(key, saved);
  let failed = true;
  read.mockImplementation(async (name) => {
    if (failed && name === key) throw new Error("indexedDB unavailable");
    return db.get(name);
  });
  const view = await visit(connected(account));
  await view.waitFor(() => expect(read).toHaveBeenCalledWith(key));
  expect(db.get(key)).toBe(saved);
  const retry = await view.findByRole("button", { name: "Retry" });
  expect(view.queryByTestId("home")).toBeNull();
  expect(view.store.getState()._hasHydrated).toBe(false);
  failed = false;
  await view.act(async () => retry.click());
  await view.findByTestId("home");
  expect(view.store.getState().lastInput).toBe("saved text");
  view.store.getState().setLastInput("after retry");
  expect(JSON.parse(db.get(key)!).state.lastInput).toBe("after retry");
  view.unmount();
});

test("workspace change discards a pending mask file read", async () => {
  const view = await visit(connected(owner()));
  await view.findByTestId("home");
  const { useAppConfig } = await import("../app/store/config");
  const { useMaskStore } = await import("../app/store/mask");
  const { MaskPage } = await import("../app/components/mask");
  const { default: locale } = await import("../app/locales");
  const { MemoryRouter } = await import("react-router-dom");
  const { render } = await import("@testing-library/react/pure");
  useAppConfig.setState({ hideBuiltinMasks: true });
  const page = render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MaskPage />
    </MemoryRouter>,
  );
  const choose = jest
    .spyOn(HTMLInputElement.prototype, "click")
    .mockImplementation(function (this: HTMLInputElement) {
      this.onchange?.call(this, {
        target: { files: [{}] },
      } as unknown as Event);
    });
  const readFile = jest
    .spyOn(FileReader.prototype, "readAsText")
    .mockImplementation(() => {});
  await view.act(async () => page.getByText(locale.UI.Import).click());
  const reader = readFile.mock.instances[0] as unknown as FileReader;
  page.unmount();
  await view.change(guest);
  await view.findByTestId("home");
  await view.act(async () => {
    reader.onload?.call(reader, {
      target: { result: JSON.stringify({ name: "private mask" }) },
    } as unknown as ProgressEvent<FileReader>);
  });
  expect(Object.values(useMaskStore.getState().masks)).toHaveLength(0);
  choose.mockRestore();
  readFile.mockRestore();
  view.unmount();
});

test("workspace switch while the Settings clear dialog is open cannot wipe the guest profile", async () => {
  const view = await visit(connected(owner()));
  await view.findByTestId("home");
  const { Settings } = await import("../app/components/settings");
  const { MemoryRouter } = await import("react-router-dom");
  const { render } = await import("@testing-library/react/pure");
  const { default: locale } = await import("../app/locales");
  const page = render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Settings />
    </MemoryRouter>,
  );
  await view.act(async () =>
    page
      .getByRole("button", { name: locale.Settings.Danger.Clear.Title })
      .click(),
  );
  const button = view.getAllByText(locale.UI.Confirm).at(-1)!;
  expect(
    view.getByText(locale.Settings.Danger.Clear.Confirm),
  ).toBeInTheDocument();
  page.unmount();
  clear.mockClear();
  await view.change(guest);
  await view.findByTestId("home");
  await view.act(async () => button.click());
  expect(clear).not.toHaveBeenCalled();
  expect(button.isConnected).toBe(false);
  view.unmount();
});

test("workspace desktop unavailable clears the view while leaving saved history with its owner", async () => {
  const account = owner();
  const view = await visit(connected(account));
  await view.findByTestId("home");
  view.store.getState().setLastInput("saved private input");
  await view.change({
    ...guest,
    identity: { status: "unavailable" },
    runtime: { status: "unavailable" },
  });
  await view.findByTestId("home");
  expect(view.draft()).toMatch(/^nextchat-guest:/);
  expect(view.store.getState().lastInput).toBe("");
  view.unmount();
  const back = await visit(connected(account));
  await back.findByTestId("home");
  expect(back.store.getState().lastInput).toBe("saved private input");
  back.unmount();
});

test("workspace uses a same-key local copy when IndexedDB confirms absence", async () => {
  const key = "nextchat-guest:chat-next-web-store";
  const copy = JSON.stringify({
    version: 3.3,
    state: { lastInput: "local copy", _hasHydrated: true },
  });
  localStorage.setItem(key, copy);
  const view = await visit(guest);
  await view.findByTestId("home");
  expect(view.store.getState().lastInput).toBe("local copy");
  view.unmount();
});

test.each([true, false])(
  "Web switching during partial hydration purges the previous stores (guest first %s)",
  async (guestFirst) => {
    const live = connected(owner());
    const web: NimiAppSessionSnapshot = {
      ...live,
      webView: live.view,
      identity: {
        status: "signed-in",
        signal: new AbortController().signal,
        viewKey: "identity-1",
        user: { accountId: "user", displayName: "User" },
      },
    };
    const source = guestFirst ? "nextchat-guest:" : "nextchat:user:";
    const destination = guestFirst ? "nextchat:user:" : "nextchat-guest:";
    const pending = Promise.withResolvers<undefined>();
    db.set(
      source + "app-config",
      JSON.stringify({
        version: 4.1,
        state: { models: [], avatar: "old-avatar", _hasHydrated: true },
      }),
    );
    db.set(
      source + "chat-next-web-store",
      JSON.stringify({
        version: 3.3,
        state: { lastInput: "old input", _hasHydrated: true },
      }),
    );
    read.mockImplementation(async (name) =>
      name === source + "sd-list" ? pending.promise : db.get(name),
    );
    const view = await visit(guestFirst ? guest : web, "web");
    const { useAppConfig } = await import("../app/store/config");
    await view.waitFor(() =>
      expect(read).toHaveBeenCalledWith(source + "sd-list"),
    );
    expect(view.queryByTestId("home")).toBeNull();
    expect(useAppConfig.getState().avatar).toBe("old-avatar");
    expect(view.store.getState().lastInput).toBe("old input");
    await view.change(guestFirst ? web : guest);
    await view.act(async () => pending.resolve(undefined));
    await view.findByTestId("home");
    expect(useAppConfig.getState().avatar).not.toBe("old-avatar");
    expect(view.store.getState().lastInput).toBe("");
    expect(db.get(destination + "app-config")).not.toContain("old-avatar");
    expect(db.get(destination + "chat-next-web-store")).not.toContain(
      "old input",
    );
    expect(db.get(source + "chat-next-web-store")).toContain("old input");
    view.unmount();
  },
);

test("workspace never overwrites a recovered IndexedDB write with an older local copy on read failure", async () => {
  const key = "nextchat-guest:chat-next-web-store";
  const first = await visit(guest);
  await first.findByTestId("home");
  write.mockRejectedValueOnce(new Error("write unavailable"));
  await first.act(async () =>
    first.store.getState().setLastInput("older local text"),
  );
  expect(JSON.parse(localStorage.getItem(key)!).state.lastInput).toBe(
    "older local text",
  );
  first.store.getState().setLastInput("newer durable text");
  const newest = db.get(key)!;
  expect(JSON.parse(newest).state.lastInput).toBe("newer durable text");
  first.unmount();
  let failed = true;
  read.mockImplementation(async (name) => {
    if (failed && name === key) throw new Error("temporary read failure");
    return db.get(name);
  });
  const back = await visit(guest);
  await back.waitFor(() =>
    expect(
      back.queryByTestId("home") ?? back.queryByRole("alert"),
    ).not.toBeNull(),
  );
  expect(JSON.parse(db.get(key)!).state.lastInput).toBe("newer durable text");
  expect(back.queryByTestId("home")).toBeNull();
  failed = false;
  await back.act(async () =>
    back.getByRole("button", { name: "Retry" }).click(),
  );
  await back.findByTestId("home");
  expect(back.store.getState().lastInput).toBe("newer durable text");
  back.unmount();
});

test("Web reconnect retains the active view during an unfinished restore", async () => {
  const makeWeb = (): NimiAppSessionSnapshot => {
    const live = connected(owner());
    const view = { viewKey: "web-1", scope: live.view!.scope };
    return {
      ...live,
      view,
      webView: view,
      identity: {
        status: "signed-in",
        signal: new AbortController().signal,
        viewKey: "identity-1",
        user: { accountId: "user", displayName: "User" },
      },
    };
  };
  const web = makeWeb();
  const pending = Promise.withResolvers<undefined>();
  read.mockImplementation(async (name) =>
    name === "nextchat:user:sd-list" ? pending.promise : db.get(name),
  );
  const view = await visit(web, "web");
  await view.waitFor(() =>
    expect(read).toHaveBeenCalledWith("nextchat:user:sd-list"),
  );
  const { activeWorkspace } = await import("../app/nimi/workspace");
  const before = activeWorkspace();
  const retained = { viewKey: "web-1", scope: null };
  await view.change({
    ...web,
    view: retained,
    webView: retained,
    runtime: { status: "recovering" },
  });
  await view.change({ ...makeWeb(), identity: web.identity });
  expect(activeWorkspace()).toBe(before);
  await view.act(async () => pending.resolve(undefined));
  await view.findByTestId("home");
  expect(
    read.mock.calls.filter(([name]) => name === "nextchat:user:app-config"),
  ).toHaveLength(1);
  expect(view.onReload).not.toHaveBeenCalled();
  view.unmount();
});
