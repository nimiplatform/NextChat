import { StoreKey } from "../constant";
import { storageKey } from "../nimi/workspace";
import { StateStorage } from "zustand/middleware";
import { get, set, del, delMany } from "idb-keyval";
import { safeLocalStorage } from "@/app/utils";

const localStorage = safeLocalStorage();

class IndexedDBStorage implements StateStorage {
  public async getItem(name: string): Promise<string | null> {
    const key = storageKey(name);
    try {
      const value = (await get(key)) ?? localStorage.getItem(key);
      return value;
    } catch (error) {
      return localStorage.getItem(key);
    }
  }

  public async setItem(name: string, value: string): Promise<void> {
    const key = storageKey(name);
    try {
      const _value = JSON.parse(value);
      if (!_value?.state?._hasHydrated) {
        console.warn("skip setItem", name);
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
