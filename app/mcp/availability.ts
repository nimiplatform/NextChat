import { createContext, useEffect, useState } from "react";
import type { NimiAppScope } from "@nimiplatform/app-shell";
import { isMcpEnabled } from "./actions";

export const McpAvailabilityContext = createContext<boolean | null>(null);

export function useMcpAvailability(
  scope: NimiAppScope | null,
  clearEpoch = 0,
) {
  const [result, setResult] = useState<{
    scope: NimiAppScope;
    enabled: boolean;
  } | null>(null);
  useEffect(() => {
    if (!scope) {
      setResult(null);
      return;
    }
    let active = true;
    const publish = (enabled: boolean) => {
      if (active && !scope.signal.aborted) setResult({ scope, enabled });
    };
    void isMcpEnabled(scope).then(publish, () => publish(false));
    return () => {
      active = false;
    };
  }, [scope, clearEpoch]);
  return scope && result?.scope === scope ? result.enabled : null;
}
