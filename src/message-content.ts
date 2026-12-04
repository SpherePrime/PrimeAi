import type { AiImage } from "astra-plugin-sdk";
import type { RouterContentPart, RouterMessage } from "./types.js";

export function imageDataUrl(image: Pick<AiImage, "mimeType" | "data">): string {
  if (!image.data || image.data.length === 0) return "";
  const mime = image.mimeType.startsWith("image/") ? image.mimeType : "image/png";
  return `data:${mime};base64,${Buffer.from(image.data).toString("base64")}`;
}

export function messageContentWithImages(
  content: unknown,
  images?: AiImage[],
): RouterMessage["content"] {
  if (!images || images.length === 0) return normalizeMessageContent(content);
  const parts: RouterContentPart[] = [];
  if (typeof content === "string") {
    if (content.trim()) parts.push({ type: "text", text: content });
  } else {
    const normalized = normalizeMessageContent(content);
    if (Array.isArray(normalized)) parts.push(...normalized);
  }
  for (const image of images) {
    const url = imageDataUrl(image);
    if (url) parts.push({ type: "image_url", image_url: { url } });
  }
  return parts.length > 0 ? parts : normalizeMessageContent(content);
}

export function normalizeMessageContent(content: unknown): RouterMessage["content"] {
  if (content === undefined || content === null) return null;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) throw new Error("Неподдерживаемое содержимое сообщения");
  return content.map((part): RouterContentPart => {
    if (part?.type === "text" && typeof part.text === "string") return { type: "text", text: part.text };
    if (part?.type !== "image_url" || typeof part.image_url?.url !== "string" || !part.image_url.url.trim()) {
      throw new Error("Изображение должно содержать URL или данные изображения");
    }
    const { url, detail } = part.image_url;
    if (detail !== undefined && !["auto", "low", "high"].includes(detail)) throw new Error("Некорректная детализация изображения");
    return { type: "image_url", image_url: { url, ...(detail === undefined ? {} : { detail }) } };
  });
}
