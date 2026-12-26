import { getClientConfig } from "../config/client";
import { STORAGE_KEY, StoreKey } from "../constant";
import { activeWorkspace } from "../nimi/workspace";
import { deepClone } from "../utils/clone";
import { createPersistStore } from "../utils/store";
import {
  AppState,
  getLocalAppState,
  mergeAppState,
  setLocalAppState,
} from "../utils/sync";
import { downloadAs, readFromFile } from "../utils";
import { showToast } from "../components/ui-lib";
import Locale from "../locales";
import { createSyncClient, ProviderType } from "../utils/cloud";

const isApp = !!getClientConfig()?.isApp;
export type SyncStore = typeof DEFAULT_SYNC_STATE;

const DEFAULT_SYNC_STATE = {
  provider: ProviderType.WebDAV,
  useProxy: false,
  proxyUrl: "",

  webdav: {
    endpoint: "",
    username: "",
    password: "",
  },

  upstash: {
    endpoint: "",
    username: STORAGE_KEY,
    apiKey: "",
  },

  lastSyncTime: 0,
  lastProvider: "",
};

export const useSyncStore = createPersistStore(
  DEFAULT_SYNC_STATE,
  (set, get) => ({
    cloudSync() {
      return createSyncClient(get()) !== null;
    },

    export() {
      const state = getLocalAppState();
      const datePart = isApp
        ? `${new Date().toLocaleDateString().replace(/\//g, "_")} ${new Date()
            .toLocaleTimeString()
            .replace(/:/g, "_")}`
        : new Date().toLocaleString();

      const fileName = `Backup-${datePart}.json`;
      downloadAs(JSON.stringify(state), fileName);
    },

    async import() {
      const workspace = activeWorkspace();
      const rawContent = await readFromFile();
      if (activeWorkspace() !== workspace) return;

      try {
        const remoteState = JSON.parse(rawContent) as AppState;
        const localState = getLocalAppState();
        mergeAppState(localState, remoteState);
        setLocalAppState(localState);
        location.reload();
      } catch {
        showToast(Locale.Settings.Sync.ImportFailed);
      }
    },

    async sync() {
      const workspace = activeWorkspace();
      const config = get();
      const client = createSyncClient(config);
      if (!client) throw new Error("Incomplete sync configuration");
      function ensureCurrent() {
        if (activeWorkspace() !== workspace || get() !== config) {
          throw new Error("Sync configuration or workspace changed");
        }
      }
      const backup = await client.get();
      ensureCurrent();
      const local = getLocalAppState();
      const remote: AppState | undefined =
        backup === null ? undefined : JSON.parse(backup);
      // Merge into a snapshot so a rejected upload leaves local chats intact.
      const merged =
        remote === undefined ? local : mergeAppState(deepClone(local), remote);
      await client.set(JSON.stringify(merged));
      ensureCurrent();
      if (remote !== undefined) {
        // Include any local edits made while the upload was pending.
        setLocalAppState(mergeAppState(getLocalAppState(), remote));
      }
      set({ lastSyncTime: Date.now(), lastProvider: config.provider });
    },

    async check() {
      const client = createSyncClient(get());
      if (!client) return false;
      try {
        return await client.check();
      } catch {
        return false;
      }
    },
  }),
  {
    name: StoreKey.Sync,
    version: 1.2,

    migrate(persistedState, version) {
      const newState = persistedState as typeof DEFAULT_SYNC_STATE;

      if (version < 1.1) {
        newState.upstash.username = STORAGE_KEY;
      }

      if (version < 1.2) {
        if (
          (persistedState as typeof DEFAULT_SYNC_STATE).proxyUrl ===
          "/api/cors/"
        ) {
          newState.proxyUrl = "";
        }
      }

      return newState as any;
    },
  },
);
