import { describe, expect, it } from "vitest";
import { automaticModelHostId, automaticModelId } from "./automatic-model.js";
import { hostModelId, hostModelIdFor, resolveHostModelId } from "./host-model-id.js";
import type { PublicModel } from "./types.js";

const models: PublicModel[] = [
  {
    id: automaticModelId,
    name: "Автоматически (наилучший пинг)",
    routeCount: 2,
    kind: "text",
    supportsVision: true,
  },
  {
    id: "opencode-go/deepseek/deepseek-v4.1-flash-1214",
    name: "deepseek-v4.1-flash-1214",
    routeCount: 1,
    kind: "text",
    tokenMultiplier: 1,
  },
  {
    id: "antigravity/gemini-4-neon",
    name: "Gemini 4 Neon",
    routeCount: 1,
    kind: "text",
    tokenMultiplier: 5,
  },
];

describe("host model ids", () => {
  it("exposes human names instead of internal ids", () => {
    expect(hostModelId(models[1])).toBe("deepseek-v4.1-flash-1214");
    expect(hostModelId(models[2])).toBe("Gemini 4 Neon");
    expect(hostModelId(models[0])).toBe(automaticModelHostId);
  });

  it("maps stored ids to host-facing ids", () => {
    expect(hostModelIdFor(models, "opencode-go/deepseek/deepseek-v4.1-flash-1214")).toBe("deepseek-v4.1-flash-1214");
    expect(hostModelIdFor(models, automaticModelId)).toBe(automaticModelHostId);
    expect(hostModelIdFor(models, "unknown-model")).toBe("unknown-model");
  });

  it("resolves host-facing and internal ids back to the server model id", () => {
    expect(resolveHostModelId(models, "deepseek-v4.1-flash-1214")).toBe("opencode-go/deepseek/deepseek-v4.1-flash-1214");
    expect(resolveHostModelId(models, "opencode-go/deepseek/deepseek-v4.1-flash-1214")).toBe("opencode-go/deepseek/deepseek-v4.1-flash-1214");
    expect(resolveHostModelId(models, automaticModelHostId)).toBe(automaticModelId);
    expect(resolveHostModelId(models, automaticModelId)).toBe(automaticModelId);
    expect(resolveHostModelId(models, "manual/model-id")).toBe("manual/model-id");
  });
});
