import type { AiChunk, AiCompleteRequest } from "astra-plugin-sdk";
import { automaticModelId } from "./automatic-model.js";
import { CompletionError } from "./completion-error.js";
import { messageContentWithImages } from "./message-content.js";
import { ReasoningStreamParser, type ReasoningStreamPart } from "./reasoning-stream.js";
import { withWebSearch } from "./web-search.js";
import type { PluginLimitsSnapshot, RouterCompletionRequest, RouterEvent } from "./types.js";

export interface AiBridgeDependencies {
  selectedModel(requestedModel: string): Promise<string>;
  strictModel(): Promise<boolean>;
  complete(request: RouterCompletionRequest, signal?: AbortSignal): AsyncIterable<RouterEvent>;
  onRoute(event: Extract<RouterEvent, { type: "route" }>): void;
  onLimits?(limits: PluginLimitsSnapshot): void;
  signal?: AbortSignal;
  webSearchToolName?: string;
  conciseResponses?: boolean;
}

function tools(request: AiCompleteRequest): RouterCompletionRequest["tools"] | undefined {
  if (!request.tools || request.tools.length === 0) return undefined;
  return request.tools.map((tool) => {
    let parameters: unknown;
    try {
      parameters = JSON.parse(tool.parametersJson);
    } catch (cause) {
      throw new Error(`Некорректная JSON-схема инструмента ${tool.name}`, { cause });
    }
    if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) {
      throw new Error(`Схема инструмента ${tool.name} должна быть объектом`);
    }
    return { name: tool.name, description: tool.description, parameters: parameters as Record<string, unknown> };
  });
}

function reasoningEnabled(request: AiCompleteRequest): boolean {
  if (request.showReasoning) return true;
  return !["", "auto", "off", "none"].includes((request.reasoningEffort ?? "").trim().toLowerCase());
}

function reasoningChunk(part: ReasoningStreamPart): AiChunk {
  return part.type === "thinking" ? { thinking: part.delta } : { text: part.delta };
}

export async function* completeForAstra(
  request: AiCompleteRequest,
  dependencies: AiBridgeDependencies,
): AsyncIterable<AiChunk | string> {
  const selectedModel = await dependencies.selectedModel(request.model);
  if (!selectedModel) throw new Error("Выберите модель на странице плагина PrimeAI");
  const strict = await dependencies.strictModel();
  const showReasoning = reasoningEnabled(request);
  const reasoningParser = showReasoning ? new ReasoningStreamParser() : null;
  const payload: RouterCompletionRequest = {
    model: selectedModel,
    messages: request.messages.map((msg) => ({
      role: msg.role,
      content: messageContentWithImages(msg.content, msg.images),
      toolCallId: msg.toolCallId || undefined,
      toolCalls: msg.toolCalls?.length
        ? msg.toolCalls.map((tc) => ({
            id: tc.id,
            name: tc.name,
            argumentsJson: tc.argumentsJson,
          }))
        : undefined,
    })),
    tools: withWebSearch(tools(request), dependencies.webSearchToolName),
    systemPrompt: request.systemPrompt ?? undefined,
    conciseResponses: dependencies.conciseResponses,
    temperature: request.temperature ?? undefined,
    maxTokens: Number.isSafeInteger(request.maxTokens) && request.maxTokens > 0 ? request.maxTokens : undefined,
    reasoningEffort: request.reasoningEffort === "max" ? "xhigh" : request.reasoningEffort?.trim() || undefined,
    showReasoning,
    strictModel: selectedModel === automaticModelId ? false : strict,
  };
  for await (const event of dependencies.complete(payload, dependencies.signal)) {
    if (event.type === "route") dependencies.onRoute(event);
    if (event.type === "limits") {
      dependencies.onLimits?.(event.limits);
      continue;
    }
    if (event.type === "text") {
      if (!reasoningParser) yield { text: event.delta };
      else for (const part of reasoningParser.push(event.delta)) yield reasoningChunk(part);
    }
    if (event.type === "thinking" && showReasoning) yield { thinking: event.delta };
    if (event.type === "tool_call") {
      const call = event.call.name === "web_search" && dependencies.webSearchToolName
        ? { ...event.call, name: dependencies.webSearchToolName }
        : event.call;
      yield { toolCall: call };
    }
    if (event.type === "done") {
      if (reasoningParser) {
        for (const part of reasoningParser.finish()) yield reasoningChunk(part);
      }
      return;
    }
    if (event.type === "error") throw new CompletionError(event.code, event.retryable, event.detail);
  }
  throw new CompletionError("STREAM_INTERRUPTED", true);
}
