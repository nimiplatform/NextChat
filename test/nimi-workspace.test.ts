import { jest } from "@jest/globals";
import type { NimiAppSessionSnapshot } from "@nimiplatform/app-shell";

const session = (id: string, viewKey = "web-1"): NimiAppSessionSnapshot => ({
  identity: {
    status: "signed-in", user: { accountId: id, displayName: "Sam" },
    viewKey: "identity-1", signal: new AbortController().signal,
  },
  runtime: { status: "recovering" },
  webView: { viewKey, scope: null }, busy: "none", issue: null, pendingRevocation: false,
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
  expect(admittedWorkspace("web", { ...first, webView: null })).toBeNull();
  expect(admittedWorkspace("web", { ...first, pendingRevocation: true })).toBeNull();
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
