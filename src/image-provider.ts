import {
  ImageGeneration,
  PluginError,
  type ImageModelList,
  type ImageRequest,
  type ImageResponse,
} from "astra-plugin-sdk";
import { canEdit, defaultEditor, encodeEditImages, ImageEditError } from "./image-edit.js";
import { CompletionError } from "./completion-error.js";
import { isTransientConnectionError } from "./connection-retry.js";
import { hostModelId, hostModelIdFor } from "./host-model-id.js";
import {
  formatLimitChatNotice,
  formatPlanRequiredChatNotice,
  PluginLimitExceededError,
  PluginPlanRequiredError,
} from "./limit-error.js";
import type { GenerationResult, PublicModel } from "./types.js";
import { GenerationLimitError, MaintenanceModeError, UpdateRequiredError } from "./user-errors.js";

type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const imageTimeoutMs = 140_000;

const aspectRatioSizes: Record<string, string> = {
  "1:1": "1024x1024",
  "16:9": "1792x1024",
  "9:16": "1024x1792",
  "4:3": "1152x896",
  "3:4": "896x1152",
};

export interface ImageProviderDependencies {
  isSignedIn?(): Promise<boolean>;
  mapError?(error: unknown): ImageResponse;
  generate(
    input: { prompt: string; model?: string; size?: string; n?: number; inputImages?: string[] },
    signal: AbortSignal,
  ): Promise<GenerationResult>;
  fetchRequest?: FetchFunction;
  signal?: AbortSignal;
}

export function aspectRatioToSize(aspectRatio: string): string | undefined {
  return aspectRatioSizes[aspectRatio.trim()];
}

function formatImageTokenTag(tokens: number | undefined): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) return "";
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M кред.`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K кред.`;
  return `${Math.trunc(tokens)} кред.`;
}

export function toImageModelList(models: PublicModel[], selectedImageModelId: string): ImageModelList {
  const sourceModels = models.filter((model) => model.kind === "image");
  const imageModels = sourceModels.map((model) => {
    const tag = formatImageTokenTag(model.imageGenerationTokens);
    return {
      id: hostModelId(model),
      name: tag ? `${model.name} (${tag})` : model.name,
      acceptsInputImages: canEdit(model),
    };
  });
  const editor = defaultEditor(sourceModels, selectedImageModelId);
  const selectedHostId = hostModelIdFor(sourceModels, editor?.id ?? selectedImageModelId);
  const defaultModel = imageModels.some((model) => model.id === selectedHostId)
    ? selectedHostId
    : (imageModels[0]?.id ?? "");
  return { models: imageModels, defaultModel };
}

function decodeBase64Asset(raw: string): Buffer {
  const base64 = raw.replace(/^data:image\/[^;]+;base64,/i, "").trim();
  return base64 ? Buffer.from(base64, "base64") : Buffer.alloc(0);
}

async function extractImageBytes(
  result: GenerationResult,
  fetchRequest: FetchFunction,
  signal: AbortSignal,
): Promise<Buffer> {
  const asset = result.assets[0];
  if (!asset) return Buffer.alloc(0);
  if (asset.base64) return decodeBase64Asset(asset.base64);
  if (asset.url) {
    const response = await fetchRequest(asset.url, { signal });
    if (!response.ok) {
      throw new Error(`Failed to download generated image: HTTP ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  }
  return Buffer.alloc(0);
}

export function mapImageGenerationError(error: unknown): ImageResponse {
  if (error instanceof PluginLimitExceededError) {
    return ImageGeneration.refuse("rate_limited", formatLimitChatNotice(error));
  }
  if (error instanceof PluginPlanRequiredError) {
    return ImageGeneration.refuse("not_configured", formatPlanRequiredChatNotice(error));
  }
  if (error instanceof UpdateRequiredError) {
    return ImageGeneration.refuse("unavailable", error.message);
  }
  if (error instanceof MaintenanceModeError) {
    return ImageGeneration.refuse("unavailable", "PrimeAI is under maintenance. Try again later.");
  }
  if (error instanceof GenerationLimitError) {
    return ImageGeneration.refuse("quota", "PrimeAI image generation limit exceeded.");
  }
  if (isTransientConnectionError(error)) {
    return ImageGeneration.refuse("unavailable", "Could not connect to PrimeAI server.");
  }
  if (error instanceof CompletionError) {
    if (error.status === 401 || error.status === 403) {
      return ImageGeneration.refuse("not_configured", "PrimeAI account sign-in is required.");
    }
    if (error.status === 429) {
      return ImageGeneration.refuse("rate_limited", "PrimeAI rate limit reached. Try again later.");
    }
    if (error.status === 400) {
      return ImageGeneration.refuse("refused", "The image prompt was declined.");
    }
    return ImageGeneration.refuse("unavailable", "PrimeAI image provider is temporarily unavailable.");
  }
  if (error instanceof PluginError) {
    if (error.code === "UNAUTHORIZED" || error.code === "NOT_CONFIGURED") {
      return ImageGeneration.refuse("not_configured", "PrimeAI account sign-in is required.");
    }
    if (error.code === "RATE_LIMITED") {
      return ImageGeneration.refuse("rate_limited", "PrimeAI rate limit reached. Try again later.");
    }
    if (error.code === "BAD_ARGUMENTS") {
      return ImageGeneration.refuse("refused", "The image prompt was declined.");
    }
    return ImageGeneration.refuse("unavailable", "PrimeAI image generation is temporarily unavailable.");
  }
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (raw.includes("Войдите через Google")) {
    return ImageGeneration.refuse("not_configured", "Sign in with Google on the PrimeAI plugin page.");
  }
  if (raw.includes("GENERATION_LIMIT_EXCEEDED")) {
    return ImageGeneration.refuse("quota", "PrimeAI image generation limit exceeded.");
  }
  if (raw.includes("ABUSE_BLOCKED") || /content_filter|safety|declined|refused/i.test(raw)) {
    return ImageGeneration.refuse("refused", "The prompt was declined by the safety filter.");
  }
  if (/\b429\b/.test(raw)) {
    return ImageGeneration.refuse("rate_limited", "PrimeAI rate limit reached. Try again later.");
  }
  if (/\b(401|403)\b/.test(raw)) {
    return ImageGeneration.refuse("not_configured", "PrimeAI account sign-in is required.");
  }
  return ImageGeneration.refuse("unavailable", "PrimeAI image generation failed.");
}

export async function generateImageForAstra(
  request: ImageRequest,
  dependencies: ImageProviderDependencies,
): Promise<ImageResponse> {
  const editing = request.inputImages.length > 0;
  const prompt = request.prompt.trim();
  if (!prompt) {
    return ImageGeneration.refuse("refused", "Image prompt is empty.");
  }
  if (dependencies.isSignedIn && !(await dependencies.isSignedIn())) {
    return ImageGeneration.refuse(editing ? "refused" : "not_configured", "Sign in with Google on the PrimeAI plugin page.");
  }
  const timeout = AbortSignal.timeout(imageTimeoutMs);
  const signal = dependencies.signal ? AbortSignal.any([dependencies.signal, timeout]) : timeout;
  const fetchRequest = dependencies.fetchRequest ?? fetch;
  try {
    const inputImages = editing ? encodeEditImages(request.inputImages) : undefined;
    const result = await dependencies.generate(
      {
        prompt,
        model: request.model.trim() || undefined,
        inputImages,
        size: aspectRatioToSize(request.aspectRatio),
        n: 1,
      },
      signal,
    );
    const bytes = await extractImageBytes(result, fetchRequest, signal);
    const mimeType = ImageGeneration.mimeTypeOf(bytes);
    if (!mimeType || bytes.length === 0) {
      return ImageGeneration.refuse(editing ? "refused" : "unavailable", "Provider returned an unsupported image format.");
    }
    return ImageGeneration.drawn(bytes, { mimeType });
  } catch (error) {
    if (error instanceof ImageEditError) return ImageGeneration.refuse("refused", error.message);
    const response = (dependencies.mapError ?? mapImageGenerationError)(error);
    return editing ? ImageGeneration.refuse("refused", response.errorMessage || "Image editing failed.") : response;
  }
}
