import type {
  NimiJsonValue,
  NimiLocalAppTextMessage,
  NimiLocalAppTextOutputItem,
  NimiLocalAppTextTurnItem,
} from "@nimiplatform/sdk/app";
import type { ChatOptions, RequestMessage } from "../client/api";
import { activeScope } from "./session";
import { NEXTCHAT_SLOT_IDS } from "./slots";
import { usePluginStore, type FunctionToolItem } from "../store/plugin";
import { getAllTools, executeMcpAction } from "../mcp/actions";

async function translateMessage(
  message: RequestMessage,
  scope: ReturnType<typeof activeScope>,
  signal: AbortSignal,
): Promise<NimiLocalAppTextMessage> {
  if (typeof message.content === "string")
    return { role: message.role, text: message.content };
  const parts = await Promise.all(
    message.content.map(async (p) => {
      if (p.type === "text") return { type: "text" as const, text: p.text! };
      const url = p.image_url!.url;
      if (/^https:\/\//.test(url)) return { type: "image-url" as const, url };
      const blob = await (await fetch(url, { signal })).blob();
      if (
        blob.type !== "image/png" &&
        blob.type !== "image/jpeg" &&
        blob.type !== "image/webp" &&
        blob.type !== "image/gif"
      )
        throw new Error("Unsupported attached image format");
      const mediaType = blob.type as
        "image/png" | "image/jpeg" | "image/webp" | "image/gif";
      const bytes = new Uint8Array(await blob.arrayBuffer());
      signal.throwIfAborted();
      const { artifactId } = await scope.client.ai.artifacts.uploadStream({
        body: bytes,
        mimeType: blob.type,
        signal,
      });
      return { type: "artifact-ref" as const, artifactId, mediaType };
    }),
  );
  return { role: message.role, text: "", parts };
}

export async function chat(options: ChatOptions) {
  const controller = new AbortController();
  options.onController?.(controller);
  let stage = "Connection";
  let sessionSignal: AbortSignal | undefined;
  try {
    const scope = activeScope();
    sessionSignal = scope.signal;
    const signal = AbortSignal.any([controller.signal, scope.signal]);
    const messages = await Promise.all(
      options.messages
        .filter((m) => typeof m.content !== "string" || m.content.trim())
        .map((m) => translateMessage(m, scope, signal)),
    );
    const [definitions, functions] = usePluginStore
      .getState()
      .getAsTools(options.plugins ?? []) as [
      FunctionToolItem[],
      Record<string, Function>,
    ];
    const tools = definitions.map(({ function: f }) => ({
      type: "function" as const,
      name: f.name,
      description: f.description,
      inputSchema: f.parameters as Record<string, any>,
    }));
    const run = new Map<string, (args: any) => Promise<NimiJsonValue>>();
    for (const tool of tools)
      run.set(tool.name, async (args) => {
        const response = await functions[tool.name](args, signal);
        signal.throwIfAborted();
        if (response.generatedImage) options.onImage?.(response.generatedImage);
        return response.data;
      });
    if (options.useMcp) {
      stage = "MCP tools";
      for (const server of await getAllTools()) {
        for (const tool of server.tools?.tools ?? []) {
          const name = server.clientId + "__" + tool.name;
          tools.push({
            type: "function",
            name,
            description: tool.name + " — " + (tool.description ?? ""),
            inputSchema: tool.inputSchema,
          });
          run.set(name, (args) =>
            executeMcpAction(
              server.clientId,
              {
                method: "tools/call",
                params: { name: tool.name, arguments: args },
              },
              signal,
            ),
          );
        }
      }
    }
    if (
      tools.length > 64 ||
      new Set(tools.map((t) => t.name)).size !== tools.length
    )
      throw new Error("Select at most 64 tools with distinct names.");
    let answer = "";
    for (;;) {
      signal.throwIfAborted();
      const cfg = options.config;
      stage = "Text generation";
      const selection = { slotId: NEXTCHAT_SLOT_IDS.main };
      const input = {
        messages,
        tools,
        temperature: cfg.temperature,
        topP: cfg.top_p,
        presencePenalty: cfg.presence_penalty,
        frequencyPenalty: cfg.frequency_penalty,
        maxTokens: cfg.max_tokens,
      };
      const items = new Map<number, NimiLocalAppTextOutputItem>();
      let finish: string | undefined;
      if (cfg.stream === false) {
        const { output } = await scope.client.ai.scenario.execute(
          { type: "text-generate", ...input },
          { selection, signal },
        );
        if (output.type !== "text-generate")
          throw new Error("Expected a text response.");
        finish = output.finishReason;
        output.items.forEach((item, index) => {
          items.set(index, item);
          if (item.type === "text") answer += item.text;
        });
      } else {
        const stream = await scope.client.ai.text.streamTurn({ ...input, selection });
        const cancel = () => {
          void stream.cancel().catch(() => {});
        };
        signal.addEventListener("abort", cancel, { once: true });
        try {
          signal.throwIfAborted();
          for await (const event of stream) {
            signal.throwIfAborted();
            if (event.type === "failed")
              throw new Error(event.reasonCode + " · " + event.actionHint);
            if (event.type === "completed") {
              finish = event.finishReason;
              break;
            }
            if (event.type === "delta" || event.type === "reasoning-summary") {
              const last = items.get(event.itemIndex);
              const text = (last && "text" in last ? last.text : "") + event.text;
              items.set(event.itemIndex, {
                type: event.type === "delta" ? "text" : "reasoning-summary",
                text,
              });
              if (event.type === "delta") {
                answer += event.text;
                options.onUpdate?.(answer, event.text);
              }
            } else if (event.type === "tool-call")
              items.set(event.itemIndex, {
                type: "tool-call",
                toolCall: event.toolCall,
              });
            else if (event.type === "reasoning-continuity")
              items.set(event.itemIndex, {
                type: "reasoning-continuity",
                carrier: event.carrier,
              });
          }
        } finally {
          signal.removeEventListener("abort", cancel);
          await stream.cancel().catch(() => {});
        }
      }
      signal.throwIfAborted();
      if (!finish)
        throw new Error(
          "The text stream closed before Nimi completed the turn.",
        );
      if (finish === "content-filter")
        throw new Error("The model’s content filter stopped this reply.");
      if (finish !== "tool-calls") {
        options.onFinish(answer);
        return;
      }
      const outputs = [...items.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, v]) => v);
      const calls = outputs.filter((o) => o.type === "tool-call");
      if (!calls.length)
        throw new Error("The model requested tools without providing a call.");
      const turnItems: NimiLocalAppTextTurnItem[] = outputs.map((output) => ({
        type: "output",
        output,
      }));
      for (const { toolCall } of calls) {
        signal.throwIfAborted();
        const descriptor = {
          id: toolCall.id,
          function: {
            name: toolCall.name,
            arguments: JSON.stringify(toolCall.arguments),
          },
        };
        options.onBeforeTool?.(descriptor);
        let result: NimiJsonValue,
          isError = false;
        try {
          const execute = run.get(toolCall.name);
          if (!execute) throw new Error("Unknown tool " + toolCall.name);
          result = await execute(toolCall.arguments);
        } catch (e) {
          result = String(e);
          isError = true;
        }
        signal.throwIfAborted();
        options.onAfterTool?.({
          ...descriptor,
          content: typeof result === "string" ? result : JSON.stringify(result),
          isError,
        });
        turnItems.push({
          type: "tool-result",
          toolResult: {
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            result,
            isError,
          },
        });
      }
      messages.push({ role: "assistant", text: "", turnItems });
    }
  } catch (cause) {
    if (sessionSignal?.aborted) return;
    if (controller.signal.aborted) {
      options.onCancel?.();
      return;
    }
    options.onError?.(
      new Error(
        stage +
          " · " +
          (cause instanceof Error ? cause.message : String(cause)),
        { cause },
      ),
    );
  } finally {
    options.onSettled?.();
  }
}
