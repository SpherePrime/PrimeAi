import { automaticModelHostId, automaticModelId } from "./automatic-model.js";
import type { PublicModel } from "./types.js";

export function hostModelId(model: Pick<PublicModel, "id" | "name">): string {
  if (model.id === automaticModelId) return automaticModelHostId;
  const name = model.name.trim();
  return name || model.id;
}

export function hostModelIdFor(models: PublicModel[], modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed) return "";
  if (trimmed === automaticModelId || trimmed === automaticModelHostId) return automaticModelHostId;
  const model = models.find((item) => item.id === trimmed) ?? models.find((item) => hostModelId(item) === trimmed);
  return model ? hostModelId(model) : trimmed;
}

export function resolveHostModelId(models: PublicModel[], requestedId: string): string {
  const trimmed = requestedId.trim();
  if (!trimmed) return "";
  if (trimmed === automaticModelId) return automaticModelId;
  if (trimmed === automaticModelHostId) return automaticModelId;
  if (models.some((model) => model.id === trimmed)) return trimmed;
  const model = models.find((item) => hostModelId(item) === trimmed);
  return model ? model.id : trimmed;
}
