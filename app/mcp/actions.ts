import { activeScope, isDesktopSession } from "../nimi/session";
import type { NimiAppScope } from "@nimiplatform/app-shell";
import type { ServerConfig, McpRequestMessage } from "./types";
type Server = {
  id: string;
  command: string;
  status: "active" | "paused" | "error";
  error: string | null;
  tools: Array<{
    name: string;
    description?: string;
    inputSchema: Record<string, any>;
  }>;
};
async function target(scope: NimiAppScope = activeScope()) {
  const matches = (await scope.client.integration.listCatalog()).filter(
    (row) => row.integrationId === "nextchat.mcp" && row.available,
  );
  scope.signal.throwIfAborted();
  if (matches.length > 1)
    throw new Error("Choose a single NextChat MCP host in Nimi Home.");
  return { scope, provider: matches[0] };
}
async function request<T>(
  operation: string,
  input: object,
  abort?: AbortSignal,
  optional = false,
): Promise<T> {
  if (isDesktopSession()) {
    const scope = activeScope();
    const { invokeShell } =
      await import("@nimiplatform/kit/shell/renderer/bridge");
    const requestId = operation === "call" ? crypto.randomUUID() : undefined;
    const cancel = () => {
      if (requestId)
        void invokeShell("nextchat.mcp.cancel", { requestId }).catch(() => {});
    };
    abort?.throwIfAborted();
    abort?.addEventListener("abort", cancel, { once: true });
    try {
      const result = await invokeShell<T>(
        "nextchat.mcp." + operation,
        requestId ? { ...input, requestId } : input,
      );
      scope.signal.throwIfAborted();
      abort?.throwIfAborted();
      return result;
    } finally {
      abort?.removeEventListener("abort", cancel);
    }
  }
  const { scope, provider } = await target();
  if (
    !provider ||
    !provider.permittedOperations.includes("nextchat.mcp." + operation)
  ) {
    if (optional) return { servers: [] } as T;
    const zh = typeof navigator !== "undefined" && navigator.language?.startsWith("zh");
    if (!provider) throw new Error(zh ? "请在主电脑打开 NextChat 桌面应用。" : "Open NextChat on your primary computer.");
    throw new Error(zh
      ? `此应用尚无权限执行 ${operation}。请在 Nimi Home 的集成设置中检查此应用的授权。`
      : `This app does not have permission to run ${operation}. Check its integration access in Nimi Home.`);
  }
  const signal = abort ? AbortSignal.any([abort, scope.signal]) : scope.signal;
  signal.throwIfAborted();
  const client = scope.client.integration;
  let call = await client.invoke({
    targetRef: provider.targetRef,
    operation: "nextchat.mcp." + operation,
    inputJson: JSON.stringify(input),
  });
  const cancel = () => {
    if (operation === "call")
      void client.cancelCall({ callId: call.callId }).catch(() => {});
  };
  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (call.status === "accepted") {
      signal.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, 150));
      signal.throwIfAborted();
      call = await client.getCall({ callId: call.callId });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
  signal.throwIfAborted();
  if (call.status !== "completed")
    throw new Error(call.errorCode || call.status);
  return JSON.parse(call.resultJson) as T;
}
async function servers(optional = true) {
  return (await request<{ servers: Server[] }>("list", {}, undefined, optional))
    .servers;
}
export async function isMcpEnabled(scope: NimiAppScope) {
  return isDesktopSession() || Boolean((await target(scope)).provider);
}
export async function getAvailableClientsCount(_access?: string) {
  return (await servers()).filter((s) => s.status === "active").length;
}
export async function getAllTools(_access?: string) {
  return (await servers()).map((s) => ({
    clientId: s.id,
    tools: { tools: s.tools },
  }));
}
export async function getClientTools(id: string, _access?: string) {
  return { tools: (await servers()).find((s) => s.id === id)?.tools ?? [] };
}
export async function getClientsStatus(_access?: string) {
  return Object.fromEntries(
    (await servers()).map((s) => [
      s.id,
      { status: s.status, errorMsg: s.error },
    ]),
  );
}
const configView = (rows: Server[]) => ({
  mcpServers: Object.fromEntries(
    rows.map((s) => [s.id, { command: s.command, args: [], status: s.status }]),
  ),
});
export async function getMcpConfigFromFile(_access?: string) {
  return isDesktopSession()
    ? request<{ mcpServers: Record<string, ServerConfig> }>("config", {})
    : configView(await servers(false));
}
export async function addMcpServer(
  id: string,
  config: ServerConfig,
  _access?: string,
) {
  return configView(
    (await request<{ servers: Server[] }>("configure", { id, config })).servers,
  );
}
export async function pauseMcpServer(id: string, _access?: string) {
  return configView(
    (await request<{ servers: Server[] }>("pause", { id })).servers,
  );
}
export async function resumeMcpServer(id: string, _access?: string) {
  await request("resume", { id });
}
export async function restartAllClients(_access?: string) {
  return configView(
    (await request<{ servers: Server[] }>("restart", {})).servers,
  );
}
export function executeMcpAction(
  id: string,
  message: McpRequestMessage,
  signal?: AbortSignal,
) {
  if (message.method !== "tools/call")
    throw new Error("Select an MCP tool to call.");
  return request<import("@nimiplatform/sdk/app").NimiJsonValue>(
    "call",
    { id, name: message.params?.name, arguments: message.params?.arguments },
    signal,
  );
}

export async function removeMcpServer(id: string) {
  await request("remove", { id });
  return getMcpConfigFromFile();
}
