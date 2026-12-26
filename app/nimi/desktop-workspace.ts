import { useEffect, useState } from "react";
import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
} from "@nimiplatform/app-shell";
import { isNimiStorageNotFoundError } from "@nimiplatform/sdk/app";
import type { WorkspaceLifecycleState } from "./workspace";

const workspacePath = "nextchat/workspace.json";

// Home shares an Electron profile across accounts. Only the opaque key lives in
// Runtime's account- and App-private storage. Never adopt unprefixed records.
async function openWorkspace(scope: NimiAppScope, current: () => boolean) {
  const storage = scope.client.storage;
  // Serialize first use across windows sharing this profile.
  return navigator.locks.request("nextchat-workspace", async () => {
    if (!current()) return null;
    let document;
    try {
      document = await storage.readJson(workspacePath);
    } catch (error) {
      if (!isNimiStorageNotFoundError(error)) throw error;
      if (!current()) return null;
      document = await storage.writeJson(workspacePath, crypto.randomUUID());
    }
    const id = document.value;
    if (
      typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        id,
      )
    ) {
      throw new Error("Invalid NextChat workspace identifier.");
    }
    return `nextchat-desktop:${id}:`;
  });
}

export function useDesktopWorkspace(
  platform: "desktop" | "web",
  snapshot: NimiAppSessionSnapshot,
  lifecycle: WorkspaceLifecycleState,
) {
  const { identity, view, runtime } = snapshot;
  const owner =
    platform === "desktop" &&
    !snapshot.revoked &&
    !lifecycle.revoked &&
    identity.status === "signed-in" &&
    !identity.signal.aborted &&
    view
      ? identity.signal
      : null;
  const scope = owner && runtime.status === "connected" ? view?.scope : null;
  const epoch = lifecycle.clearPrivateEpoch;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    owner: AbortSignal;
    scope: NimiAppScope;
    epoch: number;
    prefix: string | null;
  } | null>(null);

  useEffect(() => {
    if (!owner || !scope) return;
    let disposed = false;
    const current = () => !disposed && !owner.aborted && !scope.signal.aborted;
    const finish = (prefix: string | null) => {
      if (current()) setResult({ owner, scope, epoch, prefix });
    };
    void openWorkspace(scope, current).then(finish, () => finish(null));
    return () => {
      disposed = true;
    };
  }, [scope, owner, epoch, attempt]);

  const matches =
    result &&
    owner === result.owner &&
    epoch === result.epoch &&
    ((scope === result.scope && !scope.signal.aborted) ||
      (lifecycle.retained && view?.viewKey === result.scope.viewKey));
  return {
    pending: owner !== null && !matches,
    prefix: matches ? result.prefix : null,
    failed: Boolean(scope && matches && !result.prefix),
    retry() {
      setResult(null);
      setAttempt((value) => value + 1);
    },
  };
}
