import { StoreKey } from "../constant";
import { activeWorkspace, storageKey } from "../nimi/workspace";
import { StateStorage } from "zustand/middleware";
import { get, set, del, delMany } from "idb-keyval";
import { safeLocalStorage } from "@/app/utils";

const localStorage = safeLocalStorage();

class IndexedDBStorage implements StateStorage {
  public async getItem(name: string): Promise<string | null> {
    const owner = activeWorkspace();
    const key = storageKey(name);
    // A failed read cannot tell whether a localStorage copy is still current.
    // Only consult it after IndexedDB confirms the key is absent.
    const value = await get<string>(key);
    if (owner !== activeWorkspace()) {
      throw new Error("NextChat workspace changed.");
    }
    return value ?? localStorage.getItem(key);
  }

  public async setItem(name: string, value: string): Promise<void> {
    if (!activeWorkspace()) return;
    const key = storageKey(name);
    try {
      const _value = JSON.parse(value);
      if (!_value?.state?._hasHydrated) {
        return;
      }
      await set(key, value);
    } catch (error) {
      localStorage.setItem(key, value);
    }
  }

  public async removeItem(name: string): Promise<void> {
    const key = storageKey(name);
    try {
      await del(key);
    } finally {
      localStorage.removeItem(key);
    }
  }

  public async clear(): Promise<void> {
    const keys = Object.values(StoreKey).map(storageKey);
    try {
      await delMany(keys);
    } finally {
      for (const key of keys) localStorage.removeItem(key);
    }
  }
}

export const indexedDBStorage = new IndexedDBStorage();
