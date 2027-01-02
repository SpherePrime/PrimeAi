import { parseLimits } from "./live-protocol.js";
import { abortable, cancellableIterable } from "./request-lifecycle.js";
import { parseSse } from "./sse.js";
import type {
  BillingPaymentMethod,
  GenerationKind,
  GenerationRequest,
  GenerationResult,
  ModelTestResult,
  PluginBillingOverview,
  PluginLimitsSnapshot,
  PluginTokenBillingConfig,
  PublicModel,
  RouterCompletionRequest,
  RouterEvent,
  WebSearchResult,
} from "./types.js";
import { MaintenanceModeError } from "./user-errors.js";
import { isTransientConnectionError } from "./connection-retry.js";
import { CompletionError } from "./completion-error.js";
import { PluginLimitExceededError, PluginPlanRequiredError, type LimitWindowKind } from "./limit-error.js";
import type { AstraSession } from "./astra-session.js";
import { responseError } from "./steam-policy.js";
import { SessionToken } from "./session-token.js";

type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const validKinds = new Set<string>(["text", "image", "video"]);
const generateTimeoutMs = 15 * 60_000;
const retryBaseDelayMs = 250;

function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class RouterClient {
  private readonly sessionToken: SessionToken;
  constructor(
    private readonly serverUrl: string,
    private readonly pluginToken: string,
    private readonly fetchRequest: FetchFunction = fetch,
    private readonly accountToken?: () => Promise<string>,
    private readonly deadlines: { completionTimeoutMs?: number; idleTimeoutMs?: number } = {},
    private readonly onLimits?: (limits: PluginLimitsSnapshot) => void,
    private readonly astra?: AstraSession,
  ) {
    this.sessionToken = new SessionToken(serverUrl, fetchRequest, accountToken);
  }

  private async request(url: string, options: RequestInit, retryUnauthorized = true, rawErrors = false): Promise<Response> {
    if (this.astra) return this.astra.request(url, options, rawErrors);
    await this.accountToken?.();
    const token = this.accountToken ? await this.sessionToken.get() : this.pluginToken || await this.sessionToken.get();
    if (options.signal?.aborted) throw options.signal.reason;
    const response = await this.fetchRequest(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } });
    if (response.status !== 401 || this.pluginToken) return response;
    this.sessionToken.invalidate(token);
    if (!retryUnauthorized) return response;
    await response.body?.cancel();
    const refreshedToken = await this.sessionToken.get();
    if (options.signal?.aborted) throw options.signal.reason;
    return this.fetchRequest(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${refreshedToken}` } });
  }

  private async liveRequest(session: boolean, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(15000);
    const response = await this.request(this.serverUrl + "/api/plugin/live/" + (session ? "session" : "status"), {
      ...(session ? { method: "POST", headers: { "content-type": "application/json" }, body: "{}" } : {}),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store", redirect: "error",
    }, true, true);
    const body = await response.json() as { limits?: unknown; error?: string; ticket?: string };
    if (!response.ok) throw new Error(body.error ?? "live_unavailable");
    return { limits: parseLimits(body.limits), ticket: body.ticket };
  }

  async liveStatus() {
    return (await this.liveRequest(false)).limits;
  }

  async liveSession(signal: AbortSignal) {
    const { ticket, limits } = await this.liveRequest(true, signal);
    if (typeof ticket !== "string" || !ticket) throw new Error("live_unavailable");
    return { ticket, limits, url: this.serverUrl.replace(/^http/, "ws") + "/api/plugin/live" };
  }

  async search(query: string, limit = 5, signal?: AbortSignal): Promise<WebSearchResult> {
    const timeout = AbortSignal.timeout(60_000);
    const response = await this.request(`${this.serverUrl}/api/plugin/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, limit }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: unknown };
      throw new Error(typeof payload.error === "string" ? payload.error : "Поиск временно недоступен");
    }
    const payload = await response.json() as Partial<WebSearchResult>;
    if (payload.provider !== "duckduckgo" || typeof payload.query !== "string" || typeof payload.result !== "string" || !payload.result.trim()) {
      throw new Error("Сервер вернул некорректный результат поиска");
    }
    return payload as WebSearchResult;
  }

  newYearMode = false;

  async listModels(signal?: AbortSignal): Promise<PublicModel[]> {
    const timeout = AbortSignal.timeout(15_000);
    const response = await this.request(`${this.serverUrl}/api/plugin/models`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store" });
    if (!response.ok) throw new Error(`PrimeAI models request failed: ${response.status}`);
    const payload = await response.json() as { models?: unknown; newYearMode?: unknown };
    if (!Array.isArray(payload.models)) throw new Error("Invalid PrimeAI models response");
    const models = payload.models.filter((model): model is PublicModel => {
      if (!model || typeof model !== "object") return false;
      const value = model as Record<string, unknown>;
      return typeof value.id === "string" && typeof value.name === "string" && typeof value.routeCount === "number"
        && (typeof value.kind !== "string" || validKinds.has(value.kind));
    });
    this.newYearMode = payload.newYearMode === true;
    return models;
  }

  private async vpnHeaders(): Promise<Record<string, string>> {
    if (!this.accountToken) return {};
    const vpnToken = await this.accountToken();
    return { "x-vpn-token": vpnToken };
  }

  async getLimits(signal?: AbortSignal): Promise<PluginLimitsSnapshot> {
    const timeout = AbortSignal.timeout(15_000);
    const response = await this.request(`${this.serverUrl}/api/plugin/limits`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`PrimeAI limits request failed: ${response.status}`);
    return await response.json() as PluginLimitsSnapshot;
  }

  async transferLimits({ direction }: { direction: "to_desktop" | "to_plugin" }, signal?: AbortSignal): Promise<{ ok: true }> {
    const timeout = AbortSignal.timeout(15_000);
    const response = await this.request(`${this.serverUrl}/api/plugin/limits/transfer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
      redirect: "error",
    }, false);
    const payload = await response.json().catch(() => null) as { ok?: unknown; error?: unknown; message?: unknown } | null;
    if (!response.ok || payload?.ok !== true) {
      const message = typeof payload?.message === "string" ? payload.message : payload?.error;
      throw new Error(typeof message === "string" && message ? message : `Не удалось перенести лимиты (${response.status})`);
    }
    return { ok: true };
  }

  async getBillingPlans(signal?: AbortSignal): Promise<PluginBillingOverview> {
    const timeout = AbortSignal.timeout(15_000);
    const headers = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/plans`, {
      headers,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(payload.error || `Не удалось загрузить тарифы (${response.status})`);
    }
    return await response.json() as PluginBillingOverview;
  }

  async createBillingCheckout(
    planId: string,
    method: BillingPaymentMethod,
    months = 1,
  ): Promise<{
    status: "pending" | "success";
    orderId: string;
    paymentUrl?: string | null;
    amount: number;
    planId: string;
    planName: string;
    expiresAt?: string | null;
    balance?: number;
    limits?: PluginLimitsSnapshot | null;
  }> {
    const timeout = AbortSignal.timeout(25_000);
    const vpnHeaders = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", ...vpnHeaders },
      body: JSON.stringify({ planId, method, months }),
      signal: timeout,
    });
    const payload = await response.json().catch(() => ({})) as { error?: string } & Record<string, unknown>;
    if (!response.ok) {
      throw new Error(typeof payload.error === "string" ? payload.error : `Не удалось создать оплату (${response.status})`);
    }
    return payload as unknown as {
      status: "pending" | "success";
      orderId: string;
      paymentUrl?: string | null;
      amount: number;
      planId: string;
      planName: string;
      expiresAt?: string | null;
      balance?: number;
      limits?: PluginLimitsSnapshot | null;
    };
  }

  async getBillingRequisites(orderId: string): Promise<{
    status?: string;
    qr?: string;
    qr_image?: string;
    payment_link?: string;
    qr_code_data_url?: string;
    payment_url?: string;
    error?: string;
  }> {
    const timeout = AbortSignal.timeout(15_000);
    const vpnHeaders = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/requisites/${encodeURIComponent(orderId)}`, {
      headers: vpnHeaders,
      signal: timeout,
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({})) as {
      status?: string;
      qr?: string;
      qr_image?: string;
      payment_link?: string;
      qr_code_data_url?: string;
      payment_url?: string;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(payload.error || `Не удалось получить реквизиты (${response.status})`);
    }
    return payload;
  }

  async checkBillingStatus(orderId: string): Promise<{
    status: string;
    planId?: string;
    planName?: string;
    expiresAt?: string | null;
    limits?: PluginLimitsSnapshot | null;
    error?: string;
  }> {
    const timeout = AbortSignal.timeout(15_000);
    const vpnHeaders = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/status/${encodeURIComponent(orderId)}`, {
      headers: vpnHeaders,
      signal: timeout,
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({})) as {
      status?: string;
      planId?: string;
      planName?: string;
      expiresAt?: string | null;
      limits?: PluginLimitsSnapshot | null;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(payload.error || `Ошибка проверки оплаты (${response.status})`);
    }
    return { status: payload.status ?? "pending", ...payload };
  }

  async getTokenBillingConfig(signal?: AbortSignal): Promise<PluginTokenBillingConfig> {
    const timeout = AbortSignal.timeout(15_000);
    const headers = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/tokens/config`, {
      headers,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(payload.error || `Не удалось загрузить цены токенов (${response.status})`);
    }
    return await response.json() as PluginTokenBillingConfig;
  }

  async createTokenCheckout(
    amountRub: number,
    method: BillingPaymentMethod,
  ): Promise<{
    status: "pending" | "success";
    orderId: string;
    paymentUrl?: string | null;
    amount: number;
    tokensAmount: number;
    discountPercent: number;
    tokenBalance?: number;
    balance?: number;
    limits?: PluginLimitsSnapshot | null;
  }> {
    const timeout = AbortSignal.timeout(25_000);
    const vpnHeaders = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/tokens/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", ...vpnHeaders },
      body: JSON.stringify({ amountRub, method }),
      signal: timeout,
    });
    const payload = await response.json().catch(() => ({})) as { error?: string } & Record<string, unknown>;
    if (!response.ok) {
      throw new Error(typeof payload.error === "string" ? payload.error : `Не удалось создать оплату (${response.status})`);
    }
    return payload as unknown as {
      status: "pending" | "success";
      orderId: string;
      paymentUrl?: string | null;
      amount: number;
      tokensAmount: number;
      discountPercent: number;
      tokenBalance?: number;
      balance?: number;
      limits?: PluginLimitsSnapshot | null;
    };
  }

  async getTokenRequisites(orderId: string): Promise<{
    status?: string;
    qr?: string;
    qr_image?: string;
    payment_link?: string;
    qr_code_data_url?: string;
    payment_url?: string;
    error?: string;
  }> {
    const timeout = AbortSignal.timeout(15_000);
    const vpnHeaders = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/tokens/requisites/${encodeURIComponent(orderId)}`, {
      headers: vpnHeaders,
      signal: timeout,
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({})) as {
      status?: string;
      qr?: string;
      qr_image?: string;
      payment_link?: string;
      qr_code_data_url?: string;
      payment_url?: string;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(payload.error || `Не удалось получить реквизиты (${response.status})`);
    }
    return payload;
  }

  async checkTokenStatus(orderId: string): Promise<{
    status: string;
    tokensAmount?: number;
    tokenBalance?: number;
    limits?: PluginLimitsSnapshot | null;
    error?: string;
  }> {
    const timeout = AbortSignal.timeout(15_000);
    const vpnHeaders = await this.vpnHeaders();
    const response = await this.request(`${this.serverUrl}/api/plugin/billing/tokens/status/${encodeURIComponent(orderId)}`, {
      headers: vpnHeaders,
      signal: timeout,
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({})) as {
      status?: string;
      tokensAmount?: number;
      tokenBalance?: number;
      limits?: PluginLimitsSnapshot | null;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(payload.error || `Ошибка проверки оплаты (${response.status})`);
    }
    return { status: payload.status ?? "pending", ...payload };
  }

  async generate(kind: GenerationKind, input: Omit<GenerationRequest, "kind">, signal?: AbortSignal): Promise<GenerationResult> {
    const timeout = AbortSignal.timeout(generateTimeoutMs);
    const response = await this.request(`${this.serverUrl}/api/plugin/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, ...input }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      let errorBody = "";
      try { errorBody = await response.text(); } catch {}
      if (response.status === 403) {
        let parsed: { code?: string; error?: string; allowedTariffNames?: unknown } = {};
        try { parsed = JSON.parse(errorBody); } catch {}
        if (parsed.code === "PLAN_REQUIRED") {
          const names = Array.isArray(parsed.allowedTariffNames)
            ? parsed.allowedTariffNames.filter((n): n is string => typeof n === "string")
            : [];
          throw new PluginPlanRequiredError(parsed.error || "Модель доступна только по платной подписке", names);
        }
      }
      if (response.status === 429) {
        let parsed: {
          error?: string;
          code?: string;
          window?: unknown;
          exceeded?: unknown;
          resetInSeconds?: unknown;
          limits?: PluginLimitsSnapshot | null;
          used?: number;
          limit?: number;
          windowHours?: number;
        } = {};
        try { parsed = JSON.parse(errorBody); } catch {}
        if (parsed.code === "PLUGIN_LIMIT_EXCEEDED") {
          if (parsed.limits) this.onLimits?.(parsed.limits);
          const win = parsed.window === "5h" || parsed.window === "7d" || parsed.window === "30d" ? parsed.window : null;
          const exceeded = parsed.exceeded === "tokens" || parsed.exceeded === "requests" ? parsed.exceeded : null;
          const resetSec = typeof parsed.resetInSeconds === "number" ? parsed.resetInSeconds : 0;
          throw new PluginLimitExceededError(win, exceeded, resetSec, parsed.limits ?? null, parsed.error || "Лимит кредитов исчерпан");
        }
        const detail = parsed.error || `Лимит: ${parsed.used ?? "?"}/${parsed.limit ?? "?"} запросов за ${parsed.windowHours ?? "?"} ч`;
        throw new Error(`GENERATION_LIMIT_EXCEEDED: ${detail}`);
      }
      if (response.status === 503) {
        try {
          const payload = JSON.parse(errorBody) as { code?: unknown };
          if (payload.code === "MAINTENANCE_MODE") throw new MaintenanceModeError();
        } catch (error) {
          if (error instanceof MaintenanceModeError) throw error;
        }
      }
      throw new Error(`PrimeAI generation request failed: ${response.status} ${errorBody}`);
    }
    const payload = await response.json() as Partial<GenerationResult>;
    return {
      assets: Array.isArray(payload.assets) ? payload.assets : [],
      providerName: typeof payload.providerName === "string" ? payload.providerName : "",
      publicModelId: typeof payload.publicModelId === "string" ? payload.publicModelId : "",
      upstreamModelId: typeof payload.upstreamModelId === "string" ? payload.upstreamModelId : "",
      substituted: payload.substituted === true,
      limitRemaining: typeof payload.limitRemaining === "number" ? payload.limitRemaining : undefined,
      limits: payload.limits ?? null,
    };
  }

  async testModel(modelId: string, signal?: AbortSignal): Promise<ModelTestResult> {
    const response = await this.request(`${this.serverUrl}/api/plugin/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: modelId }),
      signal,
    });
    if (!response.ok) {
      let errorBody = "";
      try { errorBody = await response.text(); } catch {}
      if (response.status === 503) {
        try {
          const payload = JSON.parse(errorBody) as { code?: unknown };
          if (payload.code === "MAINTENANCE_MODE") throw new MaintenanceModeError();
        } catch (error) {
          if (error instanceof MaintenanceModeError) throw error;
        }
      }
      throw new Error(`PrimeAI test request failed: ${response.status} ${errorBody}`);
    }
    const payload = await response.json() as Partial<ModelTestResult>;
    return {
      ok: payload.ok === true,
      latencyMs: typeof payload.latencyMs === "number" ? payload.latencyMs : 0,
      modelId: typeof payload.modelId === "string" ? payload.modelId : modelId,
      error: typeof payload.error === "string" ? payload.error : undefined,
    };
  }

  complete(request: RouterCompletionRequest, signal?: AbortSignal): AsyncIterable<RouterEvent> {
    const controller = new AbortController();
    return cancellableIterable(this.completeRequest(request, controller, signal), controller);
  }

  private async *completeRequest(request: RouterCompletionRequest, controller: AbortController, parentSignal?: AbortSignal): AsyncIterable<RouterEvent> {
    const cancel = () => controller.abort(parentSignal?.reason);
    parentSignal?.addEventListener("abort", cancel, { once: true });
    if (parentSignal?.aborted) cancel();
    const timer = setTimeout(() => controller.abort(new CompletionError("COMPLETION_TIMEOUT", false)), this.deadlines.completionTimeoutMs ?? 30 * 60_000);
    const signal = controller.signal;
    try {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      let emitted = false;
      try {
        for await (const event of this.completeAttempt(request, signal)) {
          if (event.type === "text" || event.type === "thinking" || event.type === "tool_call") emitted = true;
          yield event;
        }
        return;
      } catch (error) {
        if (signal?.aborted || emitted || attempt >= 2 || !(isTransientConnectionError(error) || error instanceof CompletionError && error.retryable)) throw error;
      }
      await waitForRetry(retryBaseDelayMs * (2 ** attempt), signal);
    }
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", cancel);
      controller.abort();
    }
  }

  private async *completeAttempt(request: RouterCompletionRequest, signal: AbortSignal): AsyncIterable<RouterEvent> {
    const responsePromise = this.request(`${this.serverUrl}/api/plugin/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(request),
      signal,
    });
    void responsePromise.then(response => { if (signal.aborted) void response.body?.cancel().catch(() => {}); }, () => {});
    const response = await abortable(responsePromise, signal);
    if (!response.ok) {
      let errorBody = "";
      try { errorBody = await abortable(response.text(), signal); } catch (error) { if (signal.aborted) throw error; }
      if (response.status === 503) {
        try {
          const payload = JSON.parse(errorBody) as { code?: unknown };
          if (payload.code === "MAINTENANCE_MODE") throw new MaintenanceModeError();
        } catch (error) {
          if (error instanceof MaintenanceModeError) throw error;
        }
      }
      if (response.status === 403) {
        try {
          const payload = JSON.parse(errorBody) as { code?: unknown; error?: unknown; allowedTariffNames?: unknown };
          if (payload.code === "PLAN_REQUIRED") {
            const names = Array.isArray(payload.allowedTariffNames)
              ? payload.allowedTariffNames.filter((n): n is string => typeof n === "string")
              : [];
            throw new PluginPlanRequiredError(
              typeof payload.error === "string" ? payload.error : "Модель доступна только по платной подписке",
              names,
            );
          }
        } catch (error) {
          if (error instanceof PluginPlanRequiredError) throw error;
        }
      }
      if (response.status === 429) {
        try {
          const payload = JSON.parse(errorBody) as {
            code?: unknown;
            error?: unknown;
            window?: unknown;
            exceeded?: unknown;
            resetInSeconds?: unknown;
            limits?: PluginLimitsSnapshot | null;
          };
          if (payload.code === "PLUGIN_LIMIT_EXCEEDED") {
            if (payload.limits) this.onLimits?.(payload.limits);
            const win: LimitWindowKind | null = payload.window === "5h" || payload.window === "7d" || payload.window === "30d" ? payload.window : null;
            const exceeded = payload.exceeded === "tokens" || payload.exceeded === "requests" ? payload.exceeded : null;
            const resetSec = typeof payload.resetInSeconds === "number" ? payload.resetInSeconds : 0;
            throw new PluginLimitExceededError(
              win,
              exceeded,
              resetSec,
              payload.limits ?? null,
              typeof payload.error === "string" ? payload.error : "Лимит кредитов исчерпан",
            );
          }
        } catch (error) {
          if (error instanceof PluginLimitExceededError) throw error;
        }
      }
      throw new CompletionError("HTTP_ERROR", [500, 502, 503, 504].includes(response.status), errorBody, response.status);
    }
    if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
      await response.body?.cancel();
      throw new CompletionError("INVALID_RESPONSE", false);
    }
    for await (const event of parseSse(response.body, { signal, idleTimeoutMs: this.deadlines.idleTimeoutMs })) {
      if (event.type === "error") {
        if (this.astra) throw responseError(event);
        throw new CompletionError(event.code, event.retryable, event.detail);
      }
      yield event;
      if (event.type === "done") return;
    }
    throw new CompletionError("STREAM_INTERRUPTED", true);
  }
}
