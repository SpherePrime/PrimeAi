import { abortable, cancellableIterable } from "./request-lifecycle.js";
import { join } from "node:path";
import { AccountAuth } from "./account-auth.js";
import { AppInstaller } from "./app-installer.js";
import {
  ImageGeneration,
  type AiChunk,
  type AiCompleteRequest,
  type AiModelInfo,
  type AiModelList,
  type ImageModelList,
  type ImageRequest,
  type ImageResponse,
  type PluginContext,
} from "astra-plugin-sdk";
import { modelHints } from "./model-hints.js";
import { completeForAstra } from "./ai-bridge.js";
import { addAutomaticModel, automaticModelHostId, automaticModelId } from "./automatic-model.js";
import { resolveClientId } from "./client-identity.js";
import { loadDeployment } from "./deployment.js";
import { hostModelId, hostModelIdFor, resolveHostModelId } from "./host-model-id.js";
import { editModelId } from "./image-edit.js";
import { generateImageForAstra, toImageModelList } from "./image-provider.js";
import {
  formatLimitChatNotice,
  formatPlanRequiredChatNotice,
  PluginLimitExceededError,
  PluginPlanRequiredError,
} from "./limit-error.js";
import { PluginUpdateChecker, type PluginUpdateCheckerOptions } from "./plugin-updater.js";
import { ensurePrimeAiProvidersSelected } from "./provider-setup.js";
import { PluginBillingService } from "./billing.js";
import { RouterClient } from "./router-client.js";
import { PluginStateStore } from "./state.js";
import type { GenerationKind, GenerationRequest, GenerationResult, PluginLimitsSnapshot, PublicModel, RouterEvent } from "./types.js";
import { toUserFacingError, UpdateRequiredError } from "./user-errors.js";
import { webSearchToolName } from "./web-search.js";
import type { WebSearchResult } from "./types.js";

export interface RuntimePublicState {
  selectedModelId: string;
  imageModelId: string;
  videoModelId: string;
  strictModel: boolean;
  conciseResponses: boolean;
  newYearMode: boolean;
  automaticModelId: string;
  models: Array<Pick<PublicModel, "id" | "name" | "supportsVision" | "locked" | "planLabel" | "tokenMultiplier">>;
  imageModels: Array<Pick<PublicModel, "id" | "name" | "locked" | "planLabel" | "imageGenerationTokens">>;
  videoModels: Array<Pick<PublicModel, "id" | "name" | "locked" | "planLabel">>;
  limits: PluginLimitsSnapshot | null;
  openPlansRequested?: boolean;
  connected: boolean;
  lastRoute: Extract<RouterEvent, { type: "route" }> | null;
  lastPing: RuntimePingResult | null;
  lastError: string;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  updateMessage: string;
}

export interface RuntimePingResult {
  ok: boolean;
  latencyMs: number;
  modelId: string;
}

const modelSyncIntervalMs = 30_000;
const pingTimeoutMs = 10_000;

export class PrimeAiRuntime {
  async liveAccount() {
    const { waiting, email } = await this.account.state();
    if (waiting) throw new Error("identity");
    const key = await this.account.getToken();
    return { key, voiceKey: email.trim().toLowerCase() || key, client: this.client };
  }

  readonly account: AccountAuth;
  readonly billing: PluginBillingService;
  readonly installer = new AppInstaller();
  private readonly client: RouterClient;
  private readonly state: PluginStateStore;
  private readonly updater: PluginUpdateChecker;
  private readonly pluginDirectory: string;
  private readonly activeRequests = new Set<AbortController>();
  private models: PublicModel[] = [];
  private limits: PluginLimitsSnapshot | null = null;
  private pendingOpenPlans = false;
  private hostHandle: PluginContext["host"] | null = null;
  private lastRoute: Extract<RouterEvent, { type: "route" }> | null = null;
  private lastPing: RuntimePingResult | null = null;
  private lastError = "";
  private modelSyncTimer: NodeJS.Timeout | undefined;
  private modelSyncRunning = false;
  private modelRefresh: Promise<RuntimePublicState> | undefined;
  private pluginContext: Pick<PluginContext, "pluginId" | "host" | "requestSettingsChange"> | undefined;
  private providerSetupPromise: Promise<string> | undefined;

  constructor(pluginDirectory: string, account?: AccountAuth, updateOptions?: PluginUpdateCheckerOptions) {
    this.pluginDirectory = pluginDirectory;
    const deployment = loadDeployment(pluginDirectory);
    this.account = account ?? new AccountAuth(pluginDirectory);
    this.client = new RouterClient(deployment.serverUrl, deployment.pluginToken, fetch, () => this.account.getToken(), undefined, (limits) => {
      this.limits = limits;
    });
    this.state = new PluginStateStore(join(pluginDirectory, "primeai-state.json"));
    this.updater = new PluginUpdateChecker(pluginDirectory, deployment.serverUrl, updateOptions);
    this.billing = new PluginBillingService(this.client, async (limits) => {
      if (limits) {
        this.limits = limits;
      } else {
        await this.refreshLimits().catch(() => null);
      }
      await this.refreshModels().catch(() => undefined);
    });
  }

  setHost(host: PluginContext["host"] | null | undefined): void {
    this.hostHandle = host ?? null;
  }

  private openPlansInAstra(): void {
    this.pendingOpenPlans = true;
    const host = this.hostHandle ?? this.pluginContext?.host ?? null;
    if (host && typeof host.pushToUi === "function") {
      void host.pushToUi("open_primeai_plans", JSON.stringify({ openPlans: true })).catch(() => {});
    }
  }

  checkForRequiredUpdate(signal?: AbortSignal): Promise<string | null> {
    return this.updater.getRequiredUpdateMessage(signal);
  }

  ensureAstraProviders(
    ctx?: Pick<PluginContext, "pluginId" | "host" | "requestSettingsChange">,
    force = false,
  ): Promise<string> {
    if (ctx) this.pluginContext = ctx;
    if (this.providerSetupPromise) return this.providerSetupPromise;
    const run = ensurePrimeAiProvidersSelected(this.pluginContext, this.state, { force })
      .finally(() => {
        if (this.providerSetupPromise === run) this.providerSetupPromise = undefined;
      });
    this.providerSetupPromise = run;
    return run;
  }

  complete(request: AiCompleteRequest, pluginId = "dwertyfa-prime-ai", signal?: AbortSignal): AsyncIterable<AiChunk | string> {
    const controller = new AbortController();
    return cancellableIterable(this.completeRequest(request, pluginId, controller, signal), controller);
  }

  private async *completeRequest(
    request: AiCompleteRequest,
    pluginId: string,
    controller: AbortController,
    signal?: AbortSignal,
  ): AsyncIterable<AiChunk | string> {
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    this.activeRequests.add(controller);
    try {
      const updateNotice = await this.updater.getRequiredUpdateMessage(controller.signal);
      if (updateNotice) {
        yield { text: updateNotice };
        return;
      }
      const state = await abortable(this.state.load(), controller.signal);
      if (this.models.length === 0) await this.refreshModels().catch(() => undefined);
      yield* completeForAstra(request, {
        selectedModel: async (requestedModel) => {
          const textModels = this.textModels();
          const requested = resolveHostModelId(textModels, requestedModel);
          if (requested) {
            if (requested !== state.selectedModelId && textModels.some((model) => model.id === requested)) {
              await this.state.selectModel(requested).catch(() => undefined);
            }
            return requested;
          }
          const selected = resolveHostModelId(textModels, state.selectedModelId);
          return selected || automaticModelId;
        },
        strictModel: async () => true,
        conciseResponses: state.conciseResponses,
        complete: (payload, innerSignal) => this.client.complete(payload, innerSignal),
        onRoute: (route) => { this.lastRoute = route; },
        onLimits: (limits) => { this.limits = limits; },
        signal: controller.signal,
        webSearchToolName: webSearchToolName(pluginId),
      });
      this.lastError = "";
    } catch (error) {
      if (error instanceof PluginLimitExceededError) {
        if (error.limits) this.limits = error.limits;
        this.lastError = error.serverMessage;
        this.openPlansInAstra();
        yield { text: formatLimitChatNotice(error) };
        return;
      }
      if (error instanceof PluginPlanRequiredError) {
        this.lastError = error.serverMessage;
        this.openPlansInAstra();
        yield { text: formatPlanRequiredChatNotice(error) };
        return;
      }
      const userError = toUserFacingError(error);
      this.lastError = userError.message;
      throw userError;
    } finally {
      controller.abort();
      signal?.removeEventListener("abort", cancel);
      this.activeRequests.delete(controller);
    }
  }

  async aiModelList(): Promise<AiModelList> {
    if (this.models.length === 0) await this.refreshModels().catch(() => undefined);
    const state = await this.state.load();
    const textModels = this.textModels();
    const models: AiModelInfo[] = textModels.map((model) => {
      const hasCustomMult = typeof model.tokenMultiplier === "number" && Number.isFinite(model.tokenMultiplier) && model.tokenMultiplier > 0 && model.tokenMultiplier !== 1;
      const displayName = hasCustomMult ? `${model.name} (×${model.tokenMultiplier})` : model.name;
      return {
        id: hostModelId(model),
        name: displayName,
        hints: modelHints(model),
      };
    });
    if (models.length === 0) {
      models.push({
        id: automaticModelHostId,
        name: "Автоматически (наилучший пинг)",
        hints: {
          acceptsImages: true,
        },
      });
    }
    const preferredModelId = hostModelIdFor(textModels, state.selectedModelId);
    const defaultModel = models.some((model) => model.id === preferredModelId)
      ? preferredModelId
      : (models[0]?.id ?? automaticModelHostId);
    return {
      models,
      defaultModel,
      providerHints: {
        acceptsImages: textModels.length === 0 || textModels.some((model) => model.supportsVision === true),
      },
    };
  }

  async imageModelList(): Promise<ImageModelList> {
    if (this.models.length === 0) await this.refreshModels().catch(() => undefined);
    const state = await this.state.load();
    return toImageModelList(this.models, state.imageModelId);
  }

  async generateImage(
    request: ImageRequest,
    ctx?: Pick<PluginContext, "getUserIdentity">,
    signal?: AbortSignal,
  ): Promise<ImageResponse> {
    const updateNotice = await this.updater.getRequiredUpdateMessage(signal).catch(() => null);
    if (updateNotice) {
      return ImageGeneration.refuse(request.inputImages.length ? "refused" : "unavailable", updateNotice);
    }
    return generateImageForAstra(request, {
      isSignedIn: async () => (await this.account.state()).signedIn,
      generate: (input, innerSignal) => this.executeGeneration("image", input, innerSignal, ctx),
      signal,
    });
  }

  async search(query: string, limit = 5, signal?: AbortSignal): Promise<WebSearchResult> {
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    this.activeRequests.add(controller);
    try {
      const updateNotice = await this.updater.getRequiredUpdateMessage(controller.signal);
      if (updateNotice) {
        throw new UpdateRequiredError(updateNotice);
      }
      return await this.client.search(query, limit, controller.signal);
    } finally {
      signal?.removeEventListener("abort", cancel);
      this.activeRequests.delete(controller);
    }
  }

  async generate(
    kind: GenerationKind,
    input: Omit<GenerationRequest, "kind" | "clientId">,
    signal?: AbortSignal,
    ctx?: Pick<PluginContext, "getUserIdentity">,
  ): Promise<GenerationResult> {
    try {
      return await this.executeGeneration(kind, input, signal, ctx);
    } catch (error) {
      if (error instanceof UpdateRequiredError) throw error;
      const userError = toUserFacingError(error);
      this.lastError = userError.message;
      throw userError;
    }
  }

  private async executeGeneration(
    kind: GenerationKind,
    input: Omit<GenerationRequest, "kind" | "clientId">,
    signal?: AbortSignal,
    ctx?: Pick<PluginContext, "getUserIdentity">,
  ): Promise<GenerationResult> {
    const state = await this.state.load();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    this.activeRequests.add(controller);
    try {
      const updateNotice = await this.updater.getRequiredUpdateMessage(controller.signal);
      if (updateNotice) {
        throw new UpdateRequiredError(updateNotice);
      }
      const fallbackModel = kind === "image" ? state.imageModelId : state.videoModelId;
      const editing = kind === "image" && !!input.inputImages?.length;
      if (editing && !this.models.length) await this.refreshModels();
      const model = editing
        ? editModelId(this.models, input.model, fallbackModel)
        : resolveHostModelId(this.generationModels(kind), input.model?.trim() || fallbackModel.trim());
      const result = await this.client.generate(kind, {
        prompt: input.prompt,
        n: input.n,
        size: input.size,
        durationSeconds: input.durationSeconds,
        inputReference: input.inputReference,
        inputImages: input.inputImages,
        model: model || undefined,
        clientId: await resolveClientId(ctx, this.pluginDirectory),
      }, controller.signal);
      if (result.assets.length === 0) throw new Error("Сервер не вернул результат генерации");
      if (result.limits) this.limits = result.limits;
      this.lastRoute = { type: "route", providerName: result.providerName, modelId: result.publicModelId, substituted: result.substituted };
      this.lastError = "";
      return result;
    } catch (error) {
      if (error instanceof PluginLimitExceededError) {
        if (error.limits) this.limits = error.limits;
        this.lastError = error.serverMessage;
        this.openPlansInAstra();
        throw error;
      }
      if (error instanceof PluginPlanRequiredError) {
        this.lastError = error.serverMessage;
        this.openPlansInAstra();
        throw error;
      }
      if (error instanceof UpdateRequiredError) throw error;
      this.lastError = toUserFacingError(error).message;
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
      this.activeRequests.delete(controller);
    }
  }

  async refreshModels(): Promise<RuntimePublicState> {
    if (!this.modelRefresh) {
      this.modelRefresh = this.loadModels().finally(() => { this.modelRefresh = undefined; });
    }
    return this.modelRefresh;
  }

  private async loadModels(): Promise<RuntimePublicState> {
    this.models = addAutomaticModel(await this.client.listModels());
    const state = await this.state.load();
    const textModels = this.models.filter((model) => model.kind === undefined || model.kind === "text");
    const imageModels = this.models.filter((model) => model.kind === "image");
    const videoModels = this.models.filter((model) => model.kind === "video");
    if (state.selectedModelId !== automaticModelId && !textModels.some((model) => model.id === state.selectedModelId)) {
      await this.state.selectModel(automaticModelId);
    }
    if (state.imageModelId.trim() && !imageModels.some((model) => model.id === state.imageModelId)) {
      await this.state.selectImageModel("");
    }
    if (state.videoModelId.trim() && !videoModels.some((model) => model.id === state.videoModelId)) {
      await this.state.selectVideoModel("");
    }
    this.lastError = "";
    const accountState = await this.account.state().catch(() => ({ signedIn: false }));
    if (accountState.signedIn) {
      await this.refreshLimits().catch(() => null);
    } else {
      this.limits = null;
    }
    return this.publicState();
  }

  async refreshLimits(): Promise<PluginLimitsSnapshot | null> {
    const accountState = await this.account.state().catch(() => ({ signedIn: false }));
    if (!accountState.signedIn) {
      this.limits = null;
      return null;
    }
    const snapshot = await this.client.getLimits();
    this.limits = snapshot;
    return snapshot;
  }

  async transferLimits(direction: unknown): Promise<{ ok: true }> {
    if (direction !== "to_desktop" && direction !== "to_plugin") {
      throw new Error("Некорректное направление переноса лимитов");
    }
    return this.client.transferLimits({ direction });
  }

  clearAccountSessionState(): void {
    this.limits = null;
    this.billing.cancelCheckout();
  }

  startModelSync(): void {
    if (this.modelSyncTimer) return;
    void this.updater.check().catch(() => undefined);
    this.synchronizeModels();
    this.modelSyncTimer = setInterval(() => {
      void this.updater.check().catch(() => undefined);
      this.synchronizeModels();
    }, modelSyncIntervalMs);
    this.modelSyncTimer.unref();
  }

  async selectModel(modelId: string): Promise<RuntimePublicState> {
    await this.refreshModels();
    const resolvedModelId = resolveHostModelId(this.textModels(), modelId);
    if (!this.textModels().some((model) => model.id === resolvedModelId)) throw new Error("Модель недоступна");
    await this.state.selectModel(resolvedModelId);
    return this.publicState();
  }

  async selectImageModel(modelId: string): Promise<RuntimePublicState> {
    await this.refreshModels();
    const imageModels = this.generationModels("image");
    const resolvedModelId = resolveHostModelId(imageModels, modelId);
    if (modelId && !imageModels.some((model) => model.id === resolvedModelId)) throw new Error("Модель недоступна");
    await this.state.selectImageModel(resolvedModelId);
    return this.publicState();
  }

  async selectVideoModel(modelId: string): Promise<RuntimePublicState> {
    await this.refreshModels();
    if (modelId && !this.models.some((model) => model.kind === "video" && model.id === modelId)) throw new Error("Модель недоступна");
    await this.state.selectVideoModel(modelId);
    return this.publicState();
  }

  async setStrictMode(enabled: boolean): Promise<RuntimePublicState> {
    await this.state.setStrictModel(enabled);
    return this.publicState();
  }

  async setConciseResponses(enabled: boolean): Promise<RuntimePublicState> {
    await this.state.setConciseResponses(enabled);
    return this.publicState();
  }

  async testConnection(): Promise<RuntimePublicState> {
    const startedAt = Date.now();
    try {
      await Promise.all([
        this.refreshModels(),
        this.updater.check(true).catch(() => undefined),
      ]);
      this.lastPing = { ok: true, latencyMs: Date.now() - startedAt, modelId: "" };
      this.lastError = "";
    } catch (error) {
      this.lastPing = { ok: false, latencyMs: 0, modelId: "" };
      this.lastError = error instanceof Error ? error.message : "Сервер недоступен";
    }
    return this.publicState();
  }

  async pingModel(modelId: string): Promise<RuntimePublicState> {
    const resolvedModelId = resolveHostModelId(this.textModels(), modelId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), pingTimeoutMs);
    try {
      const result = await this.client.testModel(resolvedModelId, controller.signal);
      this.lastPing = { ok: result.ok, latencyMs: result.latencyMs, modelId: resolvedModelId };
      this.lastError = "";
    } catch (error) {
      this.lastPing = { ok: false, latencyMs: 0, modelId: resolvedModelId };
      this.lastError = error instanceof Error ? error.message : "Сервер недоступен";
    } finally {
      clearTimeout(timer);
    }
    return this.publicState();
  }

  async publicState(consumeOpenPlans = false): Promise<RuntimePublicState> {
    const selected = await this.state.load();
    const update = this.updater.snapshot();
    const openPlansRequested = consumeOpenPlans && this.pendingOpenPlans;
    if (openPlansRequested) {
      this.pendingOpenPlans = false;
    }
    return {
      selectedModelId: selected.selectedModelId,
      imageModelId: selected.imageModelId,
      videoModelId: selected.videoModelId,
      strictModel: true,
      conciseResponses: selected.conciseResponses,
      newYearMode: this.client.newYearMode,
      automaticModelId,
      models: this.models
        .filter((model) => model.kind === undefined || model.kind === "text")
        .map(({ id, name, supportsVision, locked, planLabel, tokenMultiplier }) => ({
          id,
          name,
          supportsVision: supportsVision === true,
          locked: locked === true,
          planLabel: planLabel ?? null,
          tokenMultiplier: typeof tokenMultiplier === "number" && tokenMultiplier > 0 ? tokenMultiplier : 1,
        })),
      imageModels: this.models
        .filter((model) => model.kind === "image")
        .map(({ id, name, locked, planLabel, imageGenerationTokens }) => ({
          id,
          name,
          locked: locked === true,
          planLabel: planLabel ?? null,
          imageGenerationTokens: typeof imageGenerationTokens === "number" && imageGenerationTokens >= 0 ? imageGenerationTokens : 0,
        })),
      videoModels: this.models.filter((model) => model.kind === "video").map(({ id, name, locked, planLabel }) => ({ id, name, locked: locked === true, planLabel: planLabel ?? null })),
      limits: this.limits,
      openPlansRequested,
      connected: this.models.length > 0 && !this.lastError,
      lastRoute: this.lastRoute,
      lastPing: this.lastPing,
      lastError: this.lastError,
      currentVersion: update.currentVersion,
      latestVersion: update.latestVersion,
      updateAvailable: update.updateAvailable,
      updateMessage: update.message,
    };
  }

  shutdown(): Promise<void> {
    if (this.modelSyncTimer) clearInterval(this.modelSyncTimer);
    this.modelSyncTimer = undefined;
    for (const controller of this.activeRequests) controller.abort();
    this.activeRequests.clear();
    return (this.providerSetupPromise ?? Promise.resolve("")).then(() => undefined, () => undefined);
  }

  private synchronizeModels(): void {
    if (this.modelSyncRunning) return;
    this.modelSyncRunning = true;
    void this.refreshModels()
      .catch((error) => {
        this.lastError = error instanceof Error ? error.message : "Сервер недоступен";
      })
      .finally(() => {
        this.modelSyncRunning = false;
      });
  }

  private textModels(): PublicModel[] {
    return this.models.filter((model) => model.kind === undefined || model.kind === "text");
  }

  private generationModels(kind: GenerationKind): PublicModel[] {
    if (kind === "image") return this.models.filter((model) => model.kind === "image");
    if (kind === "video") return this.models.filter((model) => model.kind === "video");
    return this.textModels();
  }
}
