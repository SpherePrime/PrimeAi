import { expect, it } from "vitest";
import { completeForAstra } from "./ai-bridge.js";
import { app } from "./index.js";
import { PrimeAiRuntime } from "./runtime.js";
import type { RouterCompletionRequest } from "./types.js";

it("opts into provider defaults instead of Astra's legacy 4096", () => {
  expect(app.instance.aiMaxTokensZeroIsDefault()).toBe(true);
});

it("advertises only known model capabilities using Astra effort names", async () => {
  const runtime = new PrimeAiRuntime(process.cwd());
  Object.assign(runtime, { models: [
    { id: "test", name: "Test", routeCount: 1, maxOutputTokens: 32768, reasoningEfforts: ["none", "low", "high", "xhigh", "unknown"] },
    { id: "other", name: "Other", routeCount: 1 },
  ] });
  const { models } = await runtime.aiModelList();
  expect(models[0].hints).toEqual({ acceptsImages: false, maxOutputTokens: 32768, reasoningEfforts: ["off", "low", "high", "max"] });
  expect(models[1].hints).toEqual({ acceptsImages: false });
});

async function payload(parametersJson: string, maxTokens = 0) {
  let sent: RouterCompletionRequest | undefined;
  const stream = completeForAstra({
    messages: [], model: "test", maxTokens, systemPrompt: "", temperature: 0,
    tools: [{ name: "tool_describe", description: "", parametersJson }],
    reasoningEffort: "max", showReasoning: true,
  }, {
    selectedModel: async () => "test",
    strictModel: async () => true,
    onRoute: () => undefined,
    async *complete(request) {
      sent = request;
      yield { type: "done" };
    },
  });
  await stream[Symbol.asyncIterator]().next();
  return JSON.parse(JSON.stringify(sent));
}

it("keeps Astra schemas and explicit limits, omitting a zero limit", async () => {
  const schema = { type: "object", properties: { id: { type: "string" }, ids: { type: "array", items: { type: "string" } } }, required: [] };
  const request = await payload(JSON.stringify(schema));
  expect(request.tools[0].parameters).toEqual(schema);
  expect(request).not.toHaveProperty("maxTokens");
  expect(request.reasoningEffort).toBe("xhigh");
  expect((await payload("{}", 4096)).maxTokens).toBe(4096);
});

it("reports invalid tool schemas instead of inventing parameters", async () => {
  await expect(payload("")).rejects.toThrow(/tool_describe/);
});
