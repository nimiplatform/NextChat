import type { NimiAppSession } from "@nimiplatform/kit/core/app-session";
let session: NimiAppSession;
export function isDesktopSession() {
  return session.account.kind === "home-managed";
}
export function bindSession(value: NimiAppSession) {
  session = value;
}
export function activeScope() {
  const runtime = session.getSnapshot().runtime;
  if (runtime.status !== "connected")
    throw new Error("NextChat needs a connection to Nimi.");
  runtime.scope.signal.throwIfAborted();
  return runtime.scope;
}
