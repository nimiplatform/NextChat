import {
  getNimiShell,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  type NimiAppScope,
  type NimiAppSession,
  type NimiRequireRuntimeResult,
} from "@nimiplatform/app-shell";

let overriddenSession: NimiAppSession | null = null;

export function bindSession(value: NimiAppSession | null) {
  overriddenSession = value;
}

export function isDesktopSession(): boolean {
  if (overriddenSession) {
    return overriddenSession.account.kind === "home-managed";
  }
  const shell = getNimiShell();
  if (!shell) return false;
  if (shell.session) {
    return shell.session.account.kind === "home-managed";
  }
  return shell.bootstrap.carrier === "native";
}

export function activeScope(): NimiAppScope {
  if (overriddenSession) {
    const runtime = overriddenSession.getSnapshot().runtime;
    if (runtime.status !== "connected") {
      throw new Error("NextChat needs a connection to Nimi.");
    }
    runtime.scope.signal.throwIfAborted();
    return runtime.scope;
  }
  const scope = getNimiShell()?.scope;
  if (!scope) {
    throw new Error("NextChat needs a connection to Nimi.");
  }
  scope.signal.throwIfAborted();
  return scope;
}

export async function requireSlotRuntime(options: {
  feature: string;
  slotId: string;
  silent?: boolean;
}): Promise<NimiRequireRuntimeResult> {
  if (overriddenSession) {
    const runtime = overriddenSession.getSnapshot().runtime;
    if (runtime.status === "connected" && !runtime.scope.signal.aborted) {
      return { ok: true, scope: runtime.scope };
    }
    return {
      ok: false,
      reason: "disconnected",
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: false,
      slotId: options.slotId,
    };
  }
  const shell = getNimiShell();
  if (!shell) {
    return {
      ok: false,
      reason: "shell-unavailable",
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: false,
      slotId: options.slotId,
    };
  }
  let result = shell.requireRuntime({
    feature: options.feature,
    action: "ai",
    slotId: options.slotId,
    silent: options.silent,
  });
  if (
    !result.ok &&
    result.reason === "connecting" &&
    shell.scope &&
    !shell.scope.signal.aborted
  ) {
    await shell.refreshSlot(options.slotId).catch(() => {});
    result = shell.requireRuntime({
      feature: options.feature,
      action: "ai",
      slotId: options.slotId,
      silent: options.silent,
    });
  }
  return result;
}
