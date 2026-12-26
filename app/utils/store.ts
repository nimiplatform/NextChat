import {
  purgePersistedStores,
  registerPersistedStore,
  rehydratePersistedStores,
} from "./store-registry";
import { create } from "zustand";
import { combine, persist, createJSONStorage } from "zustand/middleware";
import { Updater } from "../typing";
import { deepClone } from "./clone";
import { indexedDBStorage } from "@/app/utils/indexedDB-storage";

export { purgePersistedStores, rehydratePersistedStores };

type SecondParam<T> = T extends (
  _f: infer _F,
  _s: infer S,
  ...args: infer _U
) => any
  ? S
  : never;

type MakeUpdater<T> = {
  lastUpdateTime: number;
  _hasHydrated: boolean;

  markUpdate: () => void;
  update: Updater<T>;
  setHasHydrated: (state: boolean) => void;
};

type SetStoreState<T> = (
  partial: T | Partial<T> | ((state: T) => T | Partial<T>),
  replace?: boolean | undefined,
) => void;

export type PersistStoreLifecycleHooks<T> = {
  createResetState?: () => T;
  onReset?: () => void;
};

export function createPersistStore<T extends object, M>(
  state: T,
  methods: (
    set: SetStoreState<T & MakeUpdater<T>>,
    get: () => T & MakeUpdater<T>,
  ) => M,
  persistOptions: SecondParam<typeof persist<T & M & MakeUpdater<T>>>,
  lifecycleHooks?: PersistStoreLifecycleHooks<T>,
) {
  const initialStateSnapshot = deepClone(state) as T;
  persistOptions.storage = createJSONStorage(() => indexedDBStorage);
  persistOptions.skipHydration = true;
  const initializeStore = persistOptions.onRehydrateStorage;
  persistOptions.onRehydrateStorage = () => (state, error) => {
    if (!state || error) return;
    state.setHasHydrated(true);
    initializeStore?.(state);
  };

  const store = create(
    persist(
      combine(
        {
          ...(deepClone(initialStateSnapshot) as T),
          lastUpdateTime: 0,
          _hasHydrated: false,
        },
        (set, get) => {
          return {
            ...methods(set, get as any),

            markUpdate() {
              set({ lastUpdateTime: Date.now() } as Partial<
                T & M & MakeUpdater<T>
              >);
            },
            update(updater) {
              const state = deepClone(get());
              updater(state);
              set({
                ...state,
                lastUpdateTime: Date.now(),
              });
            },
            setHasHydrated: (state: boolean) => {
              set({ _hasHydrated: state } as Partial<T & M & MakeUpdater<T>>);
            },
          } as M & MakeUpdater<T>;
        },
      ),
      persistOptions as any,
    ),
  );

  registerPersistedStore({
    name: persistOptions.name,
    reset() {
      const nextInitial = lifecycleHooks?.createResetState
        ? lifecycleHooks.createResetState()
        : (deepClone(initialStateSnapshot) as T);
      store.setState({
        ...nextInitial,
        lastUpdateTime: 0,
        _hasHydrated: false,
      } as Partial<T & M & MakeUpdater<T>>);
      lifecycleHooks?.onReset?.();
    },
    async rehydrate() {
      await store.persist.rehydrate();
      // Zustand reports read errors through the callback and resolves rehydrate().
      if (!store.persist.hasHydrated()) {
        throw new Error(`Failed to load ${persistOptions.name}`);
      }
    },
  });

  return store;
}
