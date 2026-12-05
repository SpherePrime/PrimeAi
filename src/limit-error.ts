import type { PluginLimitsSnapshot } from "./types.js";

export type LimitWindowKind = "5h" | "7d" | "30d";

export class PluginLimitExceededError extends Error {
  constructor(
    readonly window: LimitWindowKind | null,
    readonly exceeded: "tokens" | "requests" | null,
    readonly resetInSeconds: number,
    readonly limits: PluginLimitsSnapshot | null,
    readonly serverMessage: string,
  ) {
    super(serverMessage || "Лимит PrimeAI исчерпан");
    this.name = "PluginLimitExceededError";
  }
}

export class PluginPlanRequiredError extends Error {
  constructor(
    readonly serverMessage: string,
    readonly allowedTariffNames: string[] = [],
  ) {
    super(serverMessage || "Модель доступна только по подписке");
    this.name = "PluginPlanRequiredError";
  }
}

export function formatLimitResetDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "некоторое время";
  if (seconds < 60) return "меньше минуты";
  const totalMinutes = Math.ceil(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} мин`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0 ? `${hours} ч ${minutes} мин` : `${hours} ч`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} д ${remHours} ч` : `${days} д`;
}

export function formatLimitChatNotice(error: PluginLimitExceededError): string {
  const wait = formatLimitResetDuration(error.resetInSeconds);
  let headline: string;
  if (error.window === "5h") {
    headline = `У вас закончился **5-часовой лимит** PrimeAI. Обновите тариф, чтобы продолжить прямо сейчас, или подождите сброса через **${wait}** (до 5 часов).`;
  } else if (error.window === "7d") {
    headline = `У вас закончился **недельный (7-дневный) лимит** PrimeAI. Обновите тариф, чтобы продолжить прямо сейчас, или дождитесь сброса через **${wait}**.`;
  } else if (error.window === "30d") {
    headline = `У вас закончился **месячный (30-дневный) лимит** PrimeAI. Обновите тариф, чтобы продолжить прямо сейчас, или дождитесь сброса через **${wait}**.`;
  } else {
    headline = "У вас закончились лимиты PrimeAI. Обновите тариф, чтобы продолжить общение.";
  }
  return `${headline}\n\nОткрываю страницу **PrimeAI** в Astra для выбора подписки…`;
}

export function formatPlanRequiredChatNotice(error: PluginPlanRequiredError): string {
  const planNote = error.allowedTariffNames.length > 0
    ? ` (**${error.allowedTariffNames.join(" / ")}**)`
    : "";
  return `Выбранная модель доступна только по платной подписке${planNote}. Обновите тариф на странице **PrimeAI** или выберите другую модель.\n\nОткрываю страницу **PrimeAI** в Astra…`;
}
