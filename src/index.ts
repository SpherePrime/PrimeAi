import { join } from "node:path";
import { bindCompletionCancellation, completionSignal } from "./completion-cancellation.js";
import { plugin, s, tool, UiContrib, type AiChunk, type AiCompleteRequest } from "astra-plugin-sdk";
import { PrimeAiRuntime } from "./runtime.js";
import { primeIconSvg } from "./brand.js";
import { videoReference } from "./video-reference.js";
import { createWebSearchTool } from "./web-search-tool.js";
import { AccountAuth } from "./account-auth.js";
import { withAccountChat } from "./account-chat.js";
import { SteamRuntime, steamCalls } from "./steam-runtime.js";
import { hostLocale, locale, steam, SteamError, steamError } from "./steam-policy.js";

import { LiveVoicePreferences } from "./live-preferences.js";
import { Live } from "./live.js";
import { liveCalls, liveTools } from "./live-tools.js";

let live: Live | undefined;
function liveLocale() {
  return live?.locale() ?? hostLocale();
}

function getLive() {
  if (!live) throw new Error("live_unavailable");
  return live;
}

let steamRuntime: SteamRuntime | undefined;
function getSteam(): SteamRuntime {
  if (!steamRuntime) throw new SteamError("identity");
  return steamRuntime;
}

const pluginDirectory = process.env.ASTRA_PLUGIN_DIR || process.cwd();
let account: AccountAuth | undefined;
function getAccount(): AccountAuth { return account ??= new AccountAuth(pluginDirectory); }
let runtime: PrimeAiRuntime | undefined;

function getRuntime(): PrimeAiRuntime {
  if (!runtime) {
    runtime = new PrimeAiRuntime(pluginDirectory, getAccount(), {
      fallbackDirectory: join(__dirname, ".."),
    });
    runtime.startModelSync();
  }
  return runtime;
}

async function* completeWithGuards(
  request: AiCompleteRequest,
  pluginId: string,
): AsyncIterable<AiChunk | string> {
  const signal = completionSignal();
  if (steam) {
    yield* getSteam().complete(request, pluginId, signal);
    return;
  }
  const updateNotice = await getRuntime().checkForRequiredUpdate(signal);
  if (updateNotice) {
    yield { text: updateNotice };
    return;
  }
  yield* withAccountChat(
    async () => (await getAccount().state()).signedIn,
    () => getRuntime().complete(request, pluginId, signal),
  );
}

function videoAssetUrl(asset: { url?: string; base64?: string; contentType?: string }): string {
  if (asset.url) return asset.url;
  if (asset.base64) {
    const mime = asset.contentType?.startsWith("video/") ? asset.contentType : "video/mp4";
    return `data:${mime};base64,${asset.base64}`;
  }
  return "";
}

function renderVideoAssets(assets: Array<{ url?: string; base64?: string; contentType?: string }>, english: boolean): string {
  const fileTtlNotice = english ? "The file will be deleted in 15 minutes." : "Ссылка временная: файл будет удалён через 15 минут.";
  const rendered = assets
    .map((asset) => videoAssetUrl(asset))
    .filter((url) => url.length > 0)
    .map((url, index) => {
      const label = assets.length > 1 ? `${english ? "Video" : "Видео"} ${index + 1}` : english ? "Download video" : "Скачать видео";
      return `[${label}](${url})`;
    });
  if (rendered.length === 0) return "";
  return `${rendered.join("\n\n")}\n\n${fileTtlNotice}`;
}

export const app = plugin({
  id: "dwertyfa-prime-ai",
  ai: {
    maxTokensZeroIsDefault: true,
    models: () => steam ? getSteam().aiModelList() : getRuntime().aiModelList(),
    complete: (request, context) => completeWithGuards(request, context.pluginId || "dwertyfa-prime-ai"),
  },
  image: {
    generate: (request, ctx) => steam ? getSteam().generateImage(request) : getRuntime().generateImage(request, ctx),
    models: () => steam ? getSteam().imageModelList() : getRuntime().imageModelList(),
  },
  tools: {
    ...liveTools(getLive, liveLocale),
    primeai_web_search: createWebSearchTool((query, limit) => steam ? getSteam().search(query, limit) : getRuntime().search(query, limit, AbortSignal.timeout(60_000))),
    primeai_generate_video: tool({
      wantsAttachments: true,
      description: steam && locale === "intl" ? "Generate a video up to 10 seconds long. Before calling, explain that generation takes about a minute. For animation of a reference photo set useReference=true. The file is available for 15 minutes." : "Сгенерировать видео длительностью до 10 секунд. Перед вызовом обязательно скажи пользователю: «Генерация видео займёт около минуты. Пожалуйста, подождите». Если запрошено больше 10 секунд, сообщи об ограничении и предложи ролик до 10 секунд. Если пользователь просит оживить фото или сохранить персонажа с референса, передай useReference=true и опиши движение. После генерации сообщи: «Видео доступно по временной ссылке 15 минут, потом файл автоматически удалится».",
      input: s.object({
        prompt: s.string().optional().describe("Точное описание видео, которое нужно сгенерировать"),
        durationSeconds: s.integer({ minimum: 1, maximum: 10 }).optional().describe("Длительность видео от 1 до 10 секунд"),
        useReference: s.boolean().optional().describe("По умолчанию используется одно фото из текущего сообщения. true — фото обязательно, false — генерация только по тексту."),
        size: s.string().optional().describe("Разрешение видео, например 1280x720"),
      }),
      run: async ({ prompt, durationSeconds, size, useReference }, ctx) => {
        try {
          const inputReference = videoReference(ctx.attachments ?? [], useReference);
          const input = { prompt: prompt?.trim() || "", durationSeconds, size, inputReference };
          const signal = AbortSignal.timeout(15 * 60_000);
          const result = steam ? await getSteam().generate("video", input, signal) : await getRuntime().generate("video", input, signal, ctx);
          const english = steam && hostLocale(ctx.language) === "intl";
          const rendered = renderVideoAssets(result.assets, english);
          if (!rendered) return { success: false, error: english ? "No video returned." : "Сервер не вернул видео" };
          return { success: true, result: rendered };
        } catch (error) {
          return { success: false, error: steam ? steamError(error, hostLocale(ctx.language)).message : error instanceof Error ? error.message : "Ошибка генерации видео" };
        }
      },
    }),
  },
  ui: {
    contributions: [
      {
        ...UiContrib.page("primeai-settings", "PrimeAI", "index.html", {
          iconSvg: primeIconSvg,
        }),
        transparent: true,
      },
      ...(steam ? [] : [{
        ...UiContrib.overlay("primeai-navigator", "navigator.html", { width: 1, height: 1 }),
        transparent: true,
        pointerEvents: false,
      }]),
    ],
    onCall: { ...liveCalls(getLive), ...(steam ? steamCalls(getSteam, () => live?.reset()) : {
      getDistribution: () => ({ distribution: "website", locale: liveLocale() }),
      getAuth: async () => JSON.stringify(await getAccount().state()),
      loginGoogle: async () => {
        live?.reset();
        await getAccount().login();
        void getRuntime().ensureAstraProviders();
        return JSON.stringify(await getAccount().state());
      },
      logout: async () => {
        live?.reset();
        await getAccount().logout();
        getRuntime().clearAccountSessionState();
        return JSON.stringify(await getAccount().state());
      },
      getState: () => getRuntime().publicState(true),
      getLimits: () => getRuntime().refreshLimits(),
      transferLimits: (params) => getRuntime().transferLimits(record(params).direction),
      getBilling: () => getRuntime().billing.getPlansOverview(),
      getTokenBillingConfig: () => getRuntime().billing.getTokenConfig(),
      billingStart: (params) => {
        const data = record(params);
        const method = String(data.method ?? "sbp");
        const normalizedMethod = method === "crypto" || method === "balance" ? method : "sbp";
        const planId = String(data.planId ?? "");
        const planName = String(data.planName ?? "");
        const amountRub = typeof data.amountRub === "number" ? data.amountRub : Number(data.amountRub ?? 0);
        if (planId === "tokens" && Number.isFinite(amountRub) && amountRub > 0) {
          return getRuntime().billing.startTokenCheckout(amountRub, planName, normalizedMethod);
        }
        const months = Number(data.months ?? 1);
        if (![1, 3, 6, 12].includes(months)) throw new Error("Недоступный срок подписки");
        return getRuntime().billing.startCheckout(planId, planName, normalizedMethod, months);
      },
      billingState: () => getRuntime().billing.checkoutSnapshot(),
      billingCancel: () => getRuntime().billing.cancelCheckout(),
      billingOpenLink: () => getRuntime().billing.openPaymentUrl(),
      installApp: (params) => {
        const rawApp = String(record(params).app ?? "desktop");
        return getRuntime().installer.startInstall(rawApp === "cli" ? "cli" : "desktop");
      },
      installState: () => getRuntime().installer.state(),
      installReset: () => getRuntime().installer.reset(),
      refreshModels: () => getRuntime().refreshModels(),
      selectModel: (params) => getRuntime().selectModel(String(record(params).modelId ?? "")),
      selectImageModel: (params) => getRuntime().selectImageModel(String(record(params).modelId ?? "")),
      selectVideoModel: (params) => getRuntime().selectVideoModel(String(record(params).modelId ?? "")),
      setStrictMode: (params) => getRuntime().setStrictMode(record(params).enabled === true),
      setConciseResponses: (params) => {
        const enabled = record(params).enabled;
        if (typeof enabled !== "boolean") throw new Error("Укажите состояние переключателя «Краткие ответы»");
        return getRuntime().setConciseResponses(enabled);
      },
      testConnection: () => getRuntime().testConnection(),
      pingModel: (params) => getRuntime().pingModel(String(record(params).modelId ?? "")),
    }) },
  },
  onStart: (ctx) => {
    live?.reset();
    live = new Live(() => steam ? getSteam().liveAccount() : getRuntime().liveAccount(), text => ctx.speak(text),
      undefined, undefined, () => hostLocale(ctx.language), ctx.host?.subscribeEvents.bind(ctx.host),
      new LiveVoicePreferences(pluginDirectory, steam ? "steam" : "website"));
    if (steam) {
      steamRuntime = new SteamRuntime(pluginDirectory, ctx);
      return;
    }
    getRuntime().setHost(ctx.host);
    void getRuntime().ensureAstraProviders(ctx);
  },
  onShutdown: () => {
    live?.reset();
    live = undefined;
    return steam ? steamRuntime?.shutdown() : getRuntime().shutdown();
  },
  healthCheck: async () => {
    if (steam) {
      const state = await getSteam().state();
      return "error" in state ? { healthy: false, status: state.error } : { healthy: true, status: "PrimeAI" };
    }
    try {
      const state = await getRuntime().publicState(false);
      return { healthy: true, status: state.connected ? `PrimeAI connected: ${state.selectedModelId || "model not selected"}` : "PrimeAI configured; open plugin settings" };
    } catch (error) {
      return { healthy: false, status: error instanceof Error ? error.message : "PrimeAI configuration error" };
    }
  },
});

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

bindCompletionCancellation(app);

if (require.main === module) app.run();
