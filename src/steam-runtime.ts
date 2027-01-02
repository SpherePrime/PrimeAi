import { join } from "node:path";
import { ImageGeneration, type AiCompleteRequest, type AiModelList, type ImageRequest, type PluginContext } from "astra-plugin-sdk";
import { completeForAstra } from "./ai-bridge.js";
import { AstraSession } from "./astra-session.js";
import { addAutomaticModel, automaticModelId } from "./automatic-model.js";
import { loadDeployment } from "./deployment.js";
import { hostModelId, hostModelIdFor, resolveHostModelId } from "./host-model-id.js";
import { editModelId } from "./image-edit.js";
import { generateImageForAstra, toImageModelList } from "./image-provider.js";
import { modelHints } from "./model-hints.js";
import { RouterClient } from "./router-client.js";
import { PluginStateStore } from "./state.js";
import { hostLocale, SteamError, steamError, steamLimits, steamModels } from "./steam-policy.js";
import type { GenerationKind, GenerationRequest, ModelKind, PublicModel } from "./types.js";
import { webSearchToolName } from "./web-search.js";

function available(models: PublicModel[], kind: ModelKind) {
  return models.filter(model => (model.kind ?? "text") === kind);
}

function selected(models: PublicModel[], id: string, fallback = "") {
  return models.some(model => model.id === id) ? id : fallback;
}

export class SteamRuntime {
  private readonly accounts = new Map<string, AstraSession>();
  private readonly settings: PluginStateStore;
  private readonly serverUrl: string;
  private readonly shutdownController = new AbortController();

  constructor(private readonly directory: string, private readonly ctx: PluginContext) {
    this.settings = new PluginStateStore(join(directory, "primeai-steam-state.json"));
    this.serverUrl = loadDeployment(directory).serverUrl;
  }

  get distribution() {
    return { distribution: "steam", locale: hostLocale(this.ctx.language) } as const;
  }

  shutdown() {
    this.shutdownController.abort();
    this.accounts.clear();
  }

  private async connection() {
    const accountId = await AstraSession.identity(this.ctx);
    let session = this.accounts.get(accountId);
    if (!session) {
      session = new AstraSession(this.ctx, accountId, this.serverUrl, this.directory);
      this.accounts.set(accountId, session);
    }
    const client = new RouterClient(this.serverUrl, "", fetch, undefined, undefined, undefined, session);
    return { client, session };
  }

  async liveAccount() {
    const { client, session } = await this.connection();
    return { key: session.accountId, client };
  }

  private async models(client: RouterClient) {
    const models = addAutomaticModel(steamModels(await client.listModels(this.shutdownController.signal)));
    if (this.distribution.locale === "intl" && models[0]?.id === automaticModelId) models[0].name = "Automatic (best latency)";
    return models;
  }

  async state(command = "", params: Record<string, unknown> = {}) {
    let session: AstraSession | undefined;
    try {
      const connection = await this.connection();
      session = connection.session;
      const { client } = connection;
      let linkError: SteamError | undefined;
      if (command === "link") {
        try {
          await session.link(String(params.code ?? "").trim().toUpperCase());
        } catch (error) {
          if (!(error instanceof SteamError) || error.kind !== "code") throw error;
          linkError = steamError(error, this.distribution.locale);
        }
      }
      if (command === "unlink") await session.unlink();
      const models = await this.models(client);
      const text = available(models, "text");
      const images = available(models, "image");
      const videos = available(models, "video");
      const id = String(params.modelId ?? "");
      if (command === "selectModel" || command === "selectImageModel" || command === "selectVideoModel") {
        const options = command === "selectModel" ? text : command === "selectImageModel" ? images : videos;
        if ((id || options === text) && !selected(options, id)) throw new SteamError("unavailable");
        if (options === text) await this.settings.selectModel(id);
        else if (options === images) await this.settings.selectImageModel(id);
        else await this.settings.selectVideoModel(id);
      }
      if (command === "setConciseResponses" && typeof params.enabled === "boolean") await this.settings.setConciseResponses(params.enabled);
      const settings = await this.settings.load();
      const limits = steamLimits(await client.getLimits(this.shutdownController.signal));
      await session.check();
      const label = ({ id, name }: PublicModel) => ({ id, name });
      const state = { ...this.distribution, hasIdentity: true, statusKnown: true, linked: session.linked, limits, automaticModelId,
        models: text.map(label), imageModels: images.map(label), videoModels: videos.map(label),
        selectedModelId: selected(text, settings.selectedModelId, automaticModelId),
        imageModelId: selected(images, settings.imageModelId), videoModelId: selected(videos, settings.videoModelId),
        conciseResponses: settings.conciseResponses };
      return linkError ? { ...state, errorKind: linkError.kind, error: linkError.message } : state;
    } catch (error) {
      const identityError = await session?.check().catch(reason => steamError(reason, this.distribution.locale));
      const failure = identityError ?? steamError(error, this.distribution.locale);
      const hasIdentity = failure.kind !== "identity";
      const statusKnown = hasIdentity && failure.kind !== "changed" && !!session?.statusKnown;
      return { ...this.distribution, hasIdentity, statusKnown, linked: statusKnown && !!session?.linked,
        limits: null, models: [], imageModels: [], videoModels: [], errorKind: failure.kind, error: failure.message };
    }
  }

  async aiModelList(): Promise<AiModelList> {
    try {
      const { client } = await this.connection();
      const state = await this.settings.load();
      const text = available(await this.models(client), "text");
      return { models: text.map(model => ({ id: hostModelId(model), name: model.name, hints: modelHints(model) })),
        defaultModel: hostModelIdFor(text, selected(text, state.selectedModelId, text[0]?.id)),
        providerHints: { acceptsImages: text.some(model => model.supportsVision === true) } };
    } catch (error) {
      throw steamError(error, this.distribution.locale);
    }
  }

  async imageModelList() {
    try {
      const { client } = await this.connection();
      const state = await this.settings.load();
      return toImageModelList(await this.models(client), state.imageModelId);
    } catch (error) {
      throw steamError(error, this.distribution.locale);
    }
  }

  async *complete(request: AiCompleteRequest, pluginId: string, signal?: AbortSignal) {
    try {
      const { client } = await this.connection();
      const state = await this.settings.load();
      const text = available(await this.models(client), "text");
      yield* completeForAstra(request, {
        selectedModel: async requested => {
          if (!requested) return selected(text, state.selectedModelId, automaticModelId);
          const id = resolveHostModelId(text, requested);
          if (!selected(text, id)) throw new SteamError("unavailable");
          return id;
        },
        strictModel: async () => true,
        conciseResponses: state.conciseResponses,
        complete: (payload, innerSignal) => client.complete(payload, innerSignal),
        onRoute: () => undefined,
        signal: signal ? AbortSignal.any([signal, this.shutdownController.signal]) : this.shutdownController.signal,
        webSearchToolName: webSearchToolName(pluginId),
      });
    } catch (error) {
      if (!signal?.aborted && !this.shutdownController.signal.aborted) yield { text: steamError(error, this.distribution.locale).message };
    }
  }

  async search(query: string, limit?: number) {
    try {
      const { client } = await this.connection();
      return await client.search(query, limit, this.shutdownController.signal);
    } catch (error) {
      throw steamError(error, this.distribution.locale);
    }
  }

  generateImage(request: ImageRequest) {
    return generateImageForAstra(request, {
      generate: (input, signal) => this.generate("image", input, signal),
      mapError: error => {
        const failure = steamError(error, this.distribution.locale);
        const limited = failure.kind === "requests" || failure.kind === "usage";
        return ImageGeneration.refuse(limited ? "rate_limited" : "unavailable", failure.message);
      },
    });
  }

  async generate(kind: GenerationKind, input: Omit<GenerationRequest, "kind" | "clientId">, signal: AbortSignal) {
    const { client, session } = await this.connection();
    const settings = await this.settings.load();
    const options = available(await this.models(client), kind);
    const fallback = kind === "image" ? settings.imageModelId : settings.videoModelId;
    const model = kind === "image" && input.inputImages?.length
      ? editModelId(options, input.model, fallback)
      : input.model ? resolveHostModelId(options, input.model) : selected(options, fallback);
    if (!options.length || (model && !selected(options, model))) throw new SteamError("unavailable");
    return client.generate(kind, { ...input, model: model || undefined, clientId: session.accountId }, AbortSignal.any([signal, this.shutdownController.signal]));
  }
}

export function steamCalls(runtime: () => SteamRuntime, resetLive?: () => void) {
  const call = (command: string) => async (params: unknown) => {
    const changing = command === "link" || command === "unlink";
    if (changing) resetLive?.();
    try { return JSON.stringify(await runtime().state(command, params as Record<string, unknown>)); }
    finally { if (changing) resetLive?.(); }
  };
  return {
    getDistribution: () => runtime().distribution,
    "astra.refresh": call("refresh"),
    "astra.link": call("link"),
    "astra.unlink": call("unlink"),
    selectModel: call("selectModel"),
    selectImageModel: call("selectImageModel"),
    selectVideoModel: call("selectVideoModel"),
    setConciseResponses: call("setConciseResponses"),
  };
}
