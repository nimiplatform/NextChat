import { STORAGE_KEY, StoreKey } from "@/app/constant";
import type { SyncStore } from "@/app/store/sync";
import type { SyncClient, SyncRequest } from "./index";

export function createWebDavClient(
  store: SyncStore,
  request: SyncRequest,
): SyncClient {
  const file = `${STORAGE_KEY}/backup.json`;
  const { username, password } = store.webdav;
  const headers = () => ({
    authorization: "Basic " + btoa(`${username}:${password}`),
  });

  async function read() {
    const res = await request(file, { method: "GET", headers: headers() });
    if (res.status === 404) return null;
    if (res.status !== 200)
      throw new Error(`WebDAV GET failed (${res.status})`);
    return res.text();
  }

  async function createFolder() {
    return request(STORAGE_KEY, { method: "MKCOL", headers: headers() });
  }

  return {
    async check() {
      if (!store.useProxy) {
        const res = await request("", {
          method: "PROPFIND",
          headers: { ...headers(), Depth: "0" },
        });
        return res.status === 207;
      }
      // The NextChat proxy supports only GET, PUT and MKCOL.
      const backup = await read();
      if (backup !== null) {
        return Array.isArray(JSON.parse(backup)?.[StoreKey.Chat]?.sessions);
      }
      return (await createFolder()).status === 201;
    },

    async get() {
      const backup = await read();
      if (backup === null) {
        const res = await createFolder();
        // An existing collection can return 405. Only a successful PUT saves it.
        if (res.status !== 201 && res.status !== 405) {
          throw new Error(`WebDAV MKCOL failed (${res.status})`);
        }
      }
      return backup;
    },

    async set(value) {
      const res = await request(file, {
        method: "PUT",
        headers: headers(),
        body: value,
      });
      if (![200, 201, 204].includes(res.status)) {
        throw new Error(`WebDAV PUT failed (${res.status})`);
      }
      if ((await read()) !== value)
        throw new Error("WebDAV backup did not match");
    },
  };
}
