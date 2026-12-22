export interface RegisteredPersistStore {
  name: string;
  reset: () => void;
  rehydrate: () => Promise<void>;
}

// Use var + lazy initializer so circular ESM imports during store bootstrap
// can never hit a Temporal Dead Zone before module evaluation completes.
var persistStoreRegistry: Set<RegisteredPersistStore> | undefined;

function getRegistry(): Set<RegisteredPersistStore> {
  persistStoreRegistry ??= new Set<RegisteredPersistStore>();
  return persistStoreRegistry;
}

export function registerPersistedStore(entry: RegisteredPersistStore): void {
  getRegistry().add(entry);
}

export function purgePersistedStores(): void {
  for (const entry of getRegistry()) {
    entry.reset();
  }
}

export async function rehydratePersistedStores(
  priorityName = "app-config",
): Promise<void> {
  const entries = Array.from(getRegistry());
  const priorityStores = entries.filter((entry) => entry.name === priorityName);
  const otherStores = entries.filter((entry) => entry.name !== priorityName);
  await Promise.all(priorityStores.map((entry) => entry.rehydrate()));
  await Promise.all(otherStores.map((entry) => entry.rehydrate()));
}
