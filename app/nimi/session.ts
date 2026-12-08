import {
  getNimiShell,
  type NimiAppScope,
  type NimiAppSession,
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
