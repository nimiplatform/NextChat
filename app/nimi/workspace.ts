import type { NimiAppSessionSnapshot } from "@nimiplatform/app-shell";

export function admittedWorkspace(
  platform: "desktop" | "web",
  snapshot: NimiAppSessionSnapshot,
) {
  const { identity, webView, runtime } = snapshot;
  if (identity.status !== "signed-in" || identity.signal.aborted || snapshot.pendingRevocation)
    return null;
  if (platform === "desktop") {
    // Electron already has a separate, Home-managed storage profile.
    return runtime.status === "connected"
      ? { key: identity.viewKey, prefix: "" }
      : null;
  }

  const id = identity.user?.accountId;
  if (!webView || !id) return null;
  return {
    key: webView.viewKey,
    prefix: `nextchat:${encodeURIComponent(id)}:`,
  };
}

// Zustand creates one set of stores for the page. Bind before importing Home.
// Never retarget a live store (or one of its pending writes) to a new account.
let owner: ReturnType<typeof admittedWorkspace> = null;

export function bindWorkspace(view: NonNullable<typeof owner>) {
  owner ??= view;
  return owner.key === view.key && owner.prefix === view.prefix;
}

export function storageKey(name: string) {
  return (owner?.prefix ?? "") + name;
}
