import type { PluginLimitsSnapshot, PluginLimitWindowSnapshot, PublicModel } from "./types.js";

export const steam = process.env.ASTRA_DISTRIBUTION === "steam";
export const locale = process.env.ASTRA_EDITION === "intl" ? "intl" : "ru";

export function hostLocale(language?: string): "ru" | "intl" {
  const tag = language?.trim();
  if (!tag) return locale;
  return /^ru(?:[-_]|$)/i.test(tag) ? "ru" : "intl";
}

const messages = {
  identity: ["Войдите в Astra.", "Sign in to Astra."],
  unavailable: ["Для вас эта модель недоступна.", "This model is unavailable to you."],
  requests: ["Лимит запросов исчерпан. Попробуйте позже.", "Request limit reached. Try again later."],
  usage: ["Лимит использования исчерпан. Попробуйте позже.", "Usage limit reached. Try again later."],
  retry: ["Слишком много попыток. Попробуйте позже.", "Too many attempts. Try again later."],
  code: ["Код неверен или истёк.", "The code is invalid or expired."],
  connection: ["Сервис недоступен. Попробуйте позже.", "Service unavailable. Try again later."],
  changed: ["Сеанс изменился. Повторите запрос.", "Session changed. Please try again."],
};

export class SteamError extends Error {
  constructor(readonly kind: keyof typeof messages, displayLocale = locale) {
    super(messages[kind][displayLocale === "ru" ? 0 : 1]);
  }
}

export function steamError(error: unknown, displayLocale: "ru" | "intl"): SteamError {
  return new SteamError(error instanceof SteamError ? error.kind : "connection", displayLocale);
}

export function responseError(payload: { code?: unknown; exceeded?: unknown; error?: unknown; detail?: unknown } | null, status?: number): SteamError {
  const code = payload?.code;
  if (status === 403 || code === "MODEL_UNAVAILABLE" || code === "PLAN_REQUIRED") return new SteamError("unavailable");
  if (status === 429 || code === "PLUGIN_LIMIT_EXCEEDED" || code === "GENERATION_LIMIT_EXCEEDED") {
    const usage = payload?.exceeded === "tokens" || messages.usage.includes(String(payload?.detail ?? payload?.error));
    return new SteamError(usage ? "usage" : "requests");
  }
  return new SteamError("connection");
}

const unsafeLabel = /https?:|www\.|\.[a-zа-я]{2,}(?:\b|$)|[<>@\r\n]|promo|offers?|дисконт|промо|баланс|balance|sign[ -]?in|login|войти|вход|billing|checkout|subscri|tariff|payment|credits?|upgrade|buy now|подпис|оплат|купить|тариф|кредит|₽|\$/i;

export function steamModels(models: PublicModel[]): PublicModel[] {
  return models.filter(model => !model.locked && !unsafeLabel.test(model.name) && !unsafeLabel.test(model.id))
    .map(({ id, name, kind, supportsVision, acceptsInputImages, maxOutputTokens, reasoningEfforts, routeCount }) => ({ id, name, kind, supportsVision, acceptsInputImages, maxOutputTokens, reasoningEfforts, routeCount }));
}

function limitWindow(value: PluginLimitWindowSnapshot) {
  const { usedTokens, limitTokens, usedRequests, limitRequests, percent, resetAt, resetInSeconds } = value;
  if (![usedTokens, limitTokens, usedRequests, limitRequests, percent, resetInSeconds].every(Number.isFinite)) throw new SteamError("connection");
  return { usedTokens, limitTokens, usedRequests, limitRequests, percent, resetInSeconds,
    resetAt: typeof resetAt === "string" && Number.isFinite(Date.parse(resetAt)) ? new Date(resetAt).toISOString() : null };
}

export function steamLimits(value: PluginLimitsSnapshot) {
  return { fiveHour: limitWindow(value.fiveHour), weekly: limitWindow(value.weekly), monthly: value.monthly ? limitWindow(value.monthly) : null };
}
