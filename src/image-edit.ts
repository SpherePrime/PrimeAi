import { ImageGeneration, type AiImage } from "astra-plugin-sdk";
import { resolveHostModelId } from "./host-model-id.js";
import type { PublicModel } from "./types.js";

export class ImageEditError extends Error {}

export function encodeEditImages(images: AiImage[]): string[] {
  if (images.length > 16) throw new ImageEditError("Attach at most 16 images for editing.");
  if (images.reduce((sum, image) => sum + image.data.length, 0) > 20 * 1024 * 1024) {
    throw new ImageEditError("The total size of the input images must not exceed 20 MiB.");
  }
  return images.map(({ data }) => {
    const mimeType = ImageGeneration.mimeTypeOf(data);
    if (!mimeType) throw new ImageEditError("Image editing requires PNG, JPEG or WebP input.");
    return `data:${mimeType};base64,${data.toString("base64")}`;
  });
}

export function canEdit(model: PublicModel): boolean {
  return model.kind === "image" && !model.locked && model.acceptsInputImages === true;
}

export function defaultEditor(models: PublicModel[], selected: string): PublicModel | undefined {
  const editors = models.filter(canEdit);
  return editors.find(model => model.id === selected) ?? editors[0];
}

export function editModelId(models: PublicModel[], requested: string | undefined, selected: string): string {
  const images = models.filter(model => model.kind === "image");
  const id = resolveHostModelId(images, requested ?? "");
  const editor = id ? images.find(model => model.id === id && canEdit(model)) : defaultEditor(images, selected);
  if (!editor) throw new ImageEditError("Choose a model that supports image editing.");
  return editor.id;
}
