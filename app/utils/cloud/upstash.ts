import type { SyncStore } from "@/app/store/sync";
import { chunks } from "../format";
import type { SyncClient, SyncRequest } from "./index";

export function createUpstashClient(
  store: SyncStore,
  request: SyncRequest,
): SyncClient {
  const { username, apiKey } = store.upstash;
  const countKey = `${username}-chunk-count`;
  const chunkKey = (index: number) => `${username}-chunk-${index}`;

  async function redis(key: string, value?: string) {
    const action = value === undefined ? "get" : "set";
    const res = await request(`${action}/${encodeURIComponent(key)}`, {
      method: action === "get" ? "GET" : "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: value,
    });
    if (res.status !== 200)
      throw new Error(`Upstash ${action} failed (${res.status})`);
    const data = await res.json();
    if (
      data.error ||
      (action === "set"
        ? data.result !== "OK"
        : data.result !== null && typeof data.result !== "string")
    ) {
      throw new Error(`Invalid Upstash ${action} response`);
    }
    return data.result as string | null;
  }

  async function readCount() {
    const raw = await redis(countKey);
    if (raw === null) return null;
    const count = Number(raw);
    if (!Number.isSafeInteger(count) || count < 1 || String(count) !== raw) {
      throw new Error("Invalid Upstash chunk count");
    }
    return count;
  }

  return {
    async check() {
      await readCount();
      return true;
    },

    async get() {
      const count = await readCount();
      if (count === null) return null;
      let backup = "";
      for (let i = 0; i < count; i++) {
        const chunk = await redis(chunkKey(i));
        if (!chunk) throw new Error("Missing Upstash backup chunk");
        backup += chunk;
      }
      return backup;
    },

    async set(value) {
      let count = 0;
      for (const chunk of chunks(value)) {
        await redis(chunkKey(count++), chunk);
      }
      await redis(countKey, String(count));
    },
  };
}
