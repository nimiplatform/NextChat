import type { SyncStore } from "@/app/store/sync";
import { createWebDavClient } from "./webdav";
import { createUpstashClient } from "./upstash";

export enum ProviderType {
  WebDAV = "webdav",
  UpStash = "upstash",
}

export type SyncClient = {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  check(): Promise<boolean>;
};

export type SyncRequest = (
  path: string,
  init: RequestInit,
) => Promise<Response>;

function externalUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.origin === globalThis.location?.origin ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

export function createSyncClient(store: SyncStore): SyncClient | null {
  const config = store[store.provider];
  const endpoint = externalUrl(config.endpoint);
  const proxy = store.useProxy ? externalUrl(store.proxyUrl) : null;
  if (
    !endpoint ||
    (store.useProxy && !proxy) ||
    !Object.values(config).every((value) => value.trim())
  )
    return null;

  const request: SyncRequest = (path, init) => {
    const url = new URL(proxy ?? endpoint);
    url.pathname =
      url.pathname.replace(/\/$/, "") +
      (proxy ? `/api/${store.provider}/` : "/") +
      path;
    if (proxy) {
      url.searchParams.set("endpoint", config.endpoint.trim());
      if (init.method === "MKCOL") {
        url.searchParams.set("proxy_method", "MKCOL");
        init.method = "GET";
      }
    }
    return fetch(url, {
      ...init,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
    });
  };

  return store.provider === ProviderType.WebDAV
    ? createWebDavClient(store, request)
    : createUpstashClient(store, request);
}
