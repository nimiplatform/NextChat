export async function invokeDesktopMcpCommand<T>(
  operation: string,
  input: object,
  scopeSignal: AbortSignal,
  abort?: AbortSignal,
): Promise<T> {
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
    scopeSignal.throwIfAborted();
    abort?.throwIfAborted();
    return result;
  } finally {
    abort?.removeEventListener("abort", cancel);
  }
}
