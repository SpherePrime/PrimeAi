import type { AiModelHints, AiReasoningEffort } from "astra-plugin-sdk";
import type { PublicModel } from "./types.js";

export function modelHints(model: PublicModel): AiModelHints {
  const efforts = new Set<AiReasoningEffort>();
  for (const effort of model.reasoningEfforts ?? []) {
    const level = effort === "none" ? "off" : effort === "xhigh" ? "max" : effort;
    if (level === "off" || level === "low" || level === "medium" || level === "high" || level === "max") {
      efforts.add(level);
    }
  }
  return {
    acceptsImages: model.supportsVision === true,
    ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}),
    ...(efforts.size ? { reasoningEfforts: [...efforts] } : {}),
  };
}
