import { getMcpChildEnvironment } from "./mcp-env.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { isNimiStorageNotFoundError } from "@nimiplatform/sdk/app";
import { dialog } from "electron";
import { z } from "zod";
import type { NimiElectronAppBusinessServices } from "@nimiplatform/kit/shell/electron/main";

const configSchema = z
  .object({
    command: z.string().min(1),
    args: z.array(z.string()),
    env: z.record(z.string()).optional(),
    status: z.enum(["active", "paused", "error"]).optional(),
  })
  .strict();
const idSchema = z.string().regex(/^[a-zA-Z0-9][\w.-]{0,95}$/);
const savedSchema = z.record(idSchema, configSchema);
const inputSchema = z
  .object({
    id: idSchema.optional(),
    config: configSchema.optional(),
    requestId: z.string().uuid().optional(),
    name: z.string().optional(),
    arguments: z.record(z.unknown()).optional(),
  })
  .strict();
const operations = ["list", "call"] as const;
const file = "mcp/servers.json";

export function serveMcp(
  services: NimiElectronAppBusinessServices,
  appVersion = "2.16.2",
) {
  const controller = new AbortController();
  const signal = controller.signal;
  const clients = new Map<string, Client>();
  const errors = new Map<string, string>();
  const calls = new Map<string, AbortController>();
  let configs: z.infer<typeof savedSchema> = {};
  let targetRef = "";
  async function stopClient(id: string) {
    const client = clients.get(id);
    clients.delete(id);
    errors.delete(id);
    if (client) await client.close();
  }
  async function startClient(id: string) {
    const cfg = configs[id];
    if (!cfg || cfg.status === "paused") return;
    const client = new Client({ name: "NextChat", version: appVersion });
    try {
      const env = getMcpChildEnvironment(cfg.env);
      await client.connect(
        new StdioClientTransport({ command: cfg.command, args: cfg.args, env }),
      );
      signal.throwIfAborted();
      clients.set(id, client);
    } catch (e) {
      await client.close().catch(() => {});
      signal.throwIfAborted();
      errors.set(id, String(e));
    }
  }
  async function catalogue() {
    const servers = [];
    for (const [id, cfg] of Object.entries(configs)) {
      const client = clients.get(id);
      const tools = [];
      if (client) {
        let cursor: string | undefined;
        do {
          const page = await client.listTools({ cursor });
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor);
      }
      servers.push({
        id,
        command: cfg.command,
        status: client ? "active" : errors.has(id) ? "error" : "paused",
        error: errors.get(id) ?? null,
        tools,
      });
    }
    return { servers };
  }
  async function dispatch(
    operation: string,
    value: unknown,
    consumer: string,
    callId?: string,
  ) {
    const input = inputSchema.parse(value);
    signal.throwIfAborted();
    if (operation === "nextchat.mcp.list") return catalogue();
    if (operation === "nextchat.mcp.config" && consumer === "NextChat desktop")
      return { mcpServers: configs };
    if (operation === "nextchat.mcp.call") {
      const client = clients.get(idSchema.parse(input.id));
      if (!client || !input.name) throw new Error("MCP tool is unavailable");
      const key = callId ?? input.requestId;
      if (!key || calls.has(key))
        throw new Error("Invalid MCP invocation identity");
      const call = new AbortController();
      calls.set(key, call);
      try {
        return await client.callTool(
          { name: input.name, arguments: input.arguments ?? {} },
          undefined,
          { signal: AbortSignal.any([signal, call.signal]) },
        );
      } finally {
        calls.delete(key);
      }
    }
    if (consumer !== "NextChat desktop")
      throw new Error("Manage MCP tools on the primary computer.");
    if (operation === "nextchat.mcp.cancel") {
      if (!input.requestId) throw new Error("Missing MCP invocation identity");
      calls.get(input.requestId)?.abort();
      return { canceled: true };
    }
    const id =
      operation === "nextchat.mcp.restart" ? "" : idSchema.parse(input.id);
    const cfg =
      operation === "nextchat.mcp.configure"
        ? configSchema.parse(input.config)
        : configs[id];
    if (id && !cfg) throw new Error("Unknown MCP server");
    const answer = await dialog.showMessageBox({
      type: "question",
      title: "NextChat MCP",
      message: "Allow this change to the MCP tools on this computer?",
      detail: [
        consumer,
        operation,
        id,
        cfg?.command,
        JSON.stringify(cfg?.args ?? []),
        Object.keys(cfg?.env ?? {}).join(", "),
      ].join("\n"),
      buttons: ["Cancel", "Allow"],
      defaultId: 0,
      cancelId: 0,
    });
    signal.throwIfAborted();
    if (answer.response !== 1) throw new Error("MCP change canceled");
    if (operation === "nextchat.mcp.restart") {
      for (const key of Object.keys(configs)) {
        await stopClient(key);
        await startClient(key);
      }
    } else if (operation === "nextchat.mcp.remove") {
      const next = { ...configs };
      delete next[id];
      await services.storage.writeJson(file, next);
      signal.throwIfAborted();
      configs = next;
      await stopClient(id);
    } else {
      const entry = {
        ...cfg,
        status:
          operation === "nextchat.mcp.pause"
            ? ("paused" as const)
            : ("active" as const),
      };
      const next = { ...configs, [id]: entry };
      await services.storage.writeJson(file, next);
      signal.throwIfAborted();
      configs = next;
      await stopClient(id);
      await startClient(id);
    }
    return catalogue();
  }
  const ready = (async () => {
    try {
      configs = savedSchema.parse(
        (await services.storage.readJson(file)).value,
      );
    } catch (e) {
      if (!isNimiStorageNotFoundError(e)) throw e;
    }
    for (const id of Object.keys(configs)) {
      signal.throwIfAborted();
      await startClient(id);
    }
    signal.throwIfAborted();
  })();
  async function run() {
    await ready;
    const target = await services.integration.registerProvider({
      integrationId: "nextchat.mcp",
      displayName: "NextChat MCP",
      skill:
        "List and use local MCP tools. Changes to server commands require confirmation on the host computer.",
      operations: operations.map((key) => ({
        name: "nextchat.mcp." + key,
        displayName: key,
        description: "NextChat MCP " + key,
        inputSchemaJson: JSON.stringify({ type: "object" }),
        outputSchemaJson: JSON.stringify({ type: "object" }),
        effect: key === "list" ? "read" : "write",
        supportsCancel: false,
        retryPolicy: "none",
      })),
    });
    targetRef = target.targetRef;
    while (!signal.aborted) {
      const batch = await services.integration.pollProvider({ waitMs: 25000 });
      for (const id of batch.canceledCallIds) calls.get(id)?.abort();
      for (const call of batch.calls) {
        signal.throwIfAborted();
        void dispatch(
          call.operation,
          JSON.parse(call.inputJson),
          call.consumerRef,
          call.callId,
        )
          .then(
            (value) => ({ resultJson: JSON.stringify(value), errorCode: "" }),
            () => ({
              resultJson: "",
              errorCode: "NEXTCHAT_MCP_OPERATION_FAILED",
            }),
          )
          .then((result) => {
            if (!signal.aborted)
              return services.integration.completeProvider({
                callId: call.callId,
                ...result,
              });
          })
          .catch((e) => {
            if (!signal.aborted) console.error("[NextChat MCP]", e.message);
          });
      }
    }
  }
  void run()
    .catch((e) => {
      if (!signal.aborted) console.error("[NextChat MCP]", e.message);
    })
    .finally(() => {
      if (targetRef)
        void services.integration
          .unregisterProvider({ targetRef })
          .catch(() => {});
    });
  let changes = Promise.resolve();
  return {
    async command(operation: string, payload: unknown) {
      await ready;
      if (["list", "call", "config", "cancel"].includes(operation))
        return dispatch(
          "nextchat.mcp." + operation,
          payload,
          "NextChat desktop",
        );
      const task = changes.then(() =>
        dispatch("nextchat.mcp." + operation, payload, "NextChat desktop"),
      );
      changes = task.then(
        () => {},
        () => {},
      );
      return task;
    },
    stop() {
      controller.abort();
      for (const id of clients.keys()) void stopClient(id).catch(() => {});
    },
  };
}
