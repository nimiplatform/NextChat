/** @jest-environment node */
import { jest } from "@jest/globals";
import { StoreKey } from "../app/constant";
import { activateWorkspace, GUEST_WORKSPACE } from "../app/nimi/workspace";
import { ProviderType, createSyncClient } from "../app/utils/cloud";

Object.defineProperty(globalThis, "location", {
  value: Object.assign(new URL("https://nextchat.test/"), {
    reload: jest.fn(),
  }),
});
jest.unstable_mockModule("@/app/utils/indexedDB-storage", () => ({
  indexedDBStorage: { getItem: () => null, setItem: jest.fn() },
}));
jest.unstable_mockModule("@/app/utils", () => ({
  downloadAs: jest.fn(),
  readFromFile: jest.fn(),
}));
jest.unstable_mockModule("@/app/components/ui-lib", () => ({
  showToast: jest.fn(),
}));
jest.unstable_mockModule("@/app/locales", () => ({ default: {} }));

const chat = {
  sessions: [{ id: "local", messages: [{ id: "1", content: "hello  world" }] }],
};
const initialSessions = structuredClone(chat.sessions);
const local = {
  [StoreKey.Chat]: chat,
  [StoreKey.Config]: {},
  [StoreKey.Mask]: { masks: {} },
  [StoreKey.Prompt]: { prompts: {} },
};
const chatSetter = jest.fn();
jest.unstable_mockModule("@/app/store", () => ({
  useChatStore: { getState: () => chat, setState: chatSetter },
  useAppConfig: { getState: () => local[StoreKey.Config], setState: jest.fn() },
}));
jest.unstable_mockModule("@/app/store/mask", () => ({
  useMaskStore: { getState: () => local[StoreKey.Mask], setState: jest.fn() },
}));
jest.unstable_mockModule("@/app/store/prompt", () => ({
  usePromptStore: {
    getState: () => local[StoreKey.Prompt],
    setState: jest.fn(),
  },
}));

const { useSyncStore } = await import("../app/store/sync");
const get = useSyncStore.getState;
const http = jest.mocked(fetch);
const dav = {
  endpoint: "https://dav.test/files/",
  username: "example",
  password: "secret",
};
const upstash = {
  endpoint: "https://redis.test/",
  username: "my backup",
  apiKey: "example",
};
const initial = get();
const proxy = { useProxy: true, proxyUrl: "https://proxy.test/root/" };
const reply = (status: number, text: string | null = null) =>
  http.mockResolvedValueOnce(new Response(text, { status }));
const result = (value: string | null) =>
  reply(200, JSON.stringify({ result: value }));

beforeEach(() => {
  chat.sessions = structuredClone(initialSessions);
  http.mockReset();
  chatSetter.mockClear();
  activateWorkspace(GUEST_WORKSPACE);
  useSyncStore.setState({ ...initial, webdav: dav, upstash });
});

test.each(["", "/api/cors/", "invalid", "https://nextchat.test"])(
  "an enabled but invalid proxy %p never falls back to direct or same-origin access",
  async (proxyUrl) => {
    useSyncStore.setState({ useProxy: true, proxyUrl });
    expect(get().cloudSync()).toBe(false);
    expect(await get().check()).toBe(false);
    await expect(get().sync()).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
  },
);

test.each([
  "/api/webdav",
  "https://nextchat.test",
  "file:///tmp/x",
  "https://user:secret@dav.test/",
])("an invalid direct endpoint %p sends no credentials", async (endpoint) => {
  useSyncStore.setState({ webdav: { ...dav, endpoint } });
  expect(await get().check()).toBe(false);
  await expect(get().sync()).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
});

test.each([200, 301, 404, 405, 500])(
  "WebDAV status %i is not a successful check",
  async (status) => {
    reply(status);
    expect(await get().check()).toBe(false);
  },
);

test("direct WebDAV creates the folder and marks the first sync only after a matching read", async () => {
  expect(get().useProxy).toBe(false);
  reply(207);
  expect(await get().check()).toBe(true);
  reply(404);
  reply(201);
  reply(201);
  reply(200, JSON.stringify(local));
  await get().sync();
  expect(
    http.mock.calls.map(([url, init]) => [String(url), init?.method]),
  ).toEqual([
    [dav.endpoint, "PROPFIND"],
    [dav.endpoint + "chatgpt-next-web/backup.json", "GET"],
    [dav.endpoint + "chatgpt-next-web", "MKCOL"],
    [dav.endpoint + "chatgpt-next-web/backup.json", "PUT"],
    [dav.endpoint + "chatgpt-next-web/backup.json", "GET"],
  ]);
  expect(http.mock.calls[3][1]).toMatchObject({
    redirect: "error",
    credentials: "omit",
    body: JSON.stringify(local),
  });
  expect(get().lastSyncTime).toBeGreaterThan(0);
  expect(get().lastProvider).toBe("webdav");
});

test("proxy checks refuse missing endpoints and only use the chosen proxy", async () => {
  useSyncStore.setState(proxy);
  reply(404);
  reply(405);
  expect(await get().check()).toBe(false);
  const url = new URL(String(http.mock.calls[1][0]));
  expect(url.origin + url.pathname).toBe(
    "https://proxy.test/root/api/webdav/chatgpt-next-web",
  );
  expect(url.searchParams.get("endpoint")).toBe(dav.endpoint);
  expect(url.searchParams.get("proxy_method")).toBe("MKCOL");
  expect(http.mock.calls[1][1]?.method).toBe("GET");
  reply(200, '{"error":"access denied"}');
  expect(await get().check()).toBe(false);
  reply(200, JSON.stringify(local));
  expect(await get().check()).toBe(true);
});

test.each([
  [401, ""],
  [500, ""],
  [200, ""],
  [200, "null"],
  [200, "<html>"],
] as const)(
  "WebDAV read %i with %p cannot start an upload",
  async (status, text) => {
    reply(status, text);
    await expect(get().sync()).rejects.toThrow();
    expect(http).toHaveBeenCalledTimes(1);
    expect(get().lastSyncTime).toBe(0);
  },
);

test.each([404, 405, 403, 507])(
  "WebDAV PUT %i cannot commit a merge or record success",
  async (status) => {
    const remoteChat = {
      sessions: [{ id: "new", messages: [{ id: "2", content: "remote" }] }],
    };
    reply(200, JSON.stringify({ ...local, [StoreKey.Chat]: remoteChat }));
    reply(status);
    await expect(get().sync()).rejects.toThrow("PUT");
    expect(http).toHaveBeenCalledTimes(2);
    expect(chat.sessions).toHaveLength(1);
    expect(chatSetter).not.toHaveBeenCalled();
    expect(get().lastSyncTime).toBe(0);
  },
);

test("a missing backup and a failed first write do not update the previous sync date", async () => {
  useSyncStore.setState({ lastSyncTime: 17 });
  reply(404);
  reply(405);
  reply(403);
  await expect(get().sync()).rejects.toThrow("PUT");
  expect(get().lastSyncTime).toBe(17);
});

test("a successful HTTP status with a stale backup is not a confirmed WebDAV write", async () => {
  reply(404);
  reply(201);
  reply(204);
  reply(200, "stale");
  await expect(get().sync()).rejects.toThrow("did not match");
  expect(get().lastSyncTime).toBe(0);
});

test("a workspace change during the initial read prevents upload and merge", async () => {
  reply(200, JSON.stringify(local));
  const task = get().sync();
  activateWorkspace(null);
  await expect(task).rejects.toThrow("workspace changed");
  expect(http).toHaveBeenCalledTimes(1);
  expect(chatSetter).not.toHaveBeenCalled();
});

describe("Upstash", () => {
  beforeEach(() => useSyncStore.setState({ provider: ProviderType.UpStash }));

  test("only a confirmed chunk and count mark the first backup as synced", async () => {
    result(null);
    result("OK");
    result("OK");
    await get().sync();
    expect(get().lastProvider).toBe("upstash");
    expect(get().lastSyncTime).toBeGreaterThan(0);
    expect(http.mock.calls[1][1]?.body).toBe(JSON.stringify(local));
    expect(http.mock.calls[2][1]?.body).toBe("1");
  });

  test.each([
    [401, '{"result":null}'],
    [200, '{"error":"denied"}'],
    [200, "{}"],
    [200, '{"result":"-1"}'],
    [200, "<html>"],
  ] as const)(
    "a failed or malformed read (%i, %s) never starts an upload",
    async (status, text) => {
      reply(status, text);
      await expect(get().sync()).rejects.toThrow();
      expect(http).toHaveBeenCalledTimes(1);
    },
  );

  test("an incomplete backup cannot overwrite the existing data", async () => {
    result("1");
    result(null);
    await expect(get().sync()).rejects.toThrow("Missing");
    expect(http.mock.calls.map(([, init]) => init?.method)).toEqual([
      "GET",
      "GET",
    ]);
  });

  test.each([
    [403, '{"result":"OK"}'],
    [200, '{"result":null}'],
    [200, '{"error":"denied"}'],
  ] as const)(
    "a rejected chunk (%i, %s) stops before writing the count",
    async (status, body) => {
      result(null);
      reply(status, body);
      await expect(get().sync()).rejects.toThrow();
      expect(http).toHaveBeenCalledTimes(2);
      expect(get().lastSyncTime).toBe(0);
    },
  );

  test("a rejected final count cannot mark the sync successful", async () => {
    result(null);
    result("OK");
    reply(503);
    await expect(get().sync()).rejects.toThrow();
    expect(http).toHaveBeenCalledTimes(3);
    expect(get().lastSyncTime).toBe(0);
  });

  test("an enabled proxy routes the encoded key to its configured path", async () => {
    useSyncStore.setState(proxy);
    result(null);
    expect(await get().check()).toBe(true);
    const url = new URL(String(http.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe(
      "https://proxy.test/root/api/upstash/get/my%20backup-chunk-count",
    );
    expect(url.searchParams.get("endpoint")).toBe(upstash.endpoint);
  });

  test("direct round-trip preserves spaces and UTF-8 across chunks without logging backup contents", async () => {
    const saved = new Map<string, string>();
    const log = jest.spyOn(console, "log");
    try {
      http.mockImplementation(async (url, init) => {
        const { origin, pathname } = new URL(String(url));
        expect(origin).toBe("https://redis.test");
        const [, action, key] = pathname.split("/");
        if (action === "set") saved.set(key, String(init?.body));
        return Response.json({
          result: action === "set" ? "OK" : (saved.get(key) ?? null),
        });
      });
      const value = "x".repeat(999998) + "😀 hello  world ";
      const client = createSyncClient(get())!;
      await client.set(value);
      expect(saved.get("my%20backup-chunk-count")).toBe("2");
      expect(await client.get()).toBe(value);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

test("a confirmed merge preserves edits made while a WebDAV write is pending", async () => {
  const remote = { id: "2", content: "remote" };
  const edit = { id: "3", content: "pending local change" };
  const sessions = [{ id: "local", messages: [remote] }];
  reply(200, JSON.stringify({ ...local, [StoreKey.Chat]: { sessions } }));
  let uploaded = "";
  http.mockImplementationOnce(async (_, init) => {
    uploaded = String(init?.body);
    chat.sessions[0].messages.push(edit);
    return new Response(null, { status: 204 });
  });
  http.mockImplementationOnce(async () => new Response(uploaded));
  await get().sync();
  const sent = JSON.parse(uploaded)[StoreKey.Chat].sessions[0].messages;
  expect(sent.map((m: { id: string }) => m.id)).toEqual(["1", "2"]);
  expect(chat.sessions[0].messages).toEqual(
    expect.arrayContaining([remote, edit]),
  );
  expect(chatSetter).toHaveBeenCalledTimes(1);
});

test("a workspace change discards a pending local settings import", async () => {
  const { readFromFile } = await import("../app/utils");
  const pending = Promise.withResolvers<string>();
  jest.mocked(readFromFile).mockReturnValueOnce(pending.promise);
  const task = get().import();
  activateWorkspace({
    kind: "account",
    key: "account",
    prefix: "test-account:",
  });
  pending.resolve(
    JSON.stringify({
      ...local,
      [StoreKey.Chat]: {
        sessions: [
          { id: "other", messages: [{ id: "other", content: "private" }] },
        ],
      },
    }),
  );
  await task;
  expect(chatSetter).not.toHaveBeenCalled();
  expect(chat.sessions).toEqual(initialSessions);
});

test("local settings import still merges data into the original workspace", async () => {
  const { readFromFile } = await import("../app/utils");
  jest.mocked(readFromFile).mockResolvedValueOnce(
    JSON.stringify({
      ...local,
      [StoreKey.Chat]: {
        sessions: [
          { id: "import", messages: [{ id: "import", content: "imported" }] },
        ],
      },
    }),
  );
  await get().import();
  expect(chatSetter).toHaveBeenCalledTimes(1);
  expect(chat.sessions.map((session) => session.id)).toContain("import");
});
