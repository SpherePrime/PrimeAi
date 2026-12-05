import { routingErrorMessage } from "./routing-error-message.js";
import { isTransientConnectionError } from "./connection-retry.js";
import { BadArguments, PluginError, RateLimited, Timeout, Unauthorized, Unavailable } from "astra-plugin-sdk";
import { CompletionError } from "./completion-error.js";
import { PluginLimitExceededError, PluginPlanRequiredError } from "./limit-error.js";

const maintenanceMessage = "Сейчас технические работы. Повторите попытку позже";
const genericErrorMessage = "Произошла ошибка. Повторите запрос";
const modelUnavailablePattern = /MODEL_UNAVAILABLE|Модель .* недоступна/i;
const generationLimitPattern = /GENERATION_LIMIT_EXCEEDED/i;
const pluginLimitPattern = /PLUGIN_LIMIT_EXCEEDED/i;
const planRequiredPattern = /PLAN_REQUIRED/i;

export class MaintenanceModeError extends Error {
  constructor() {
    super(maintenanceMessage);
    this.name = "MaintenanceModeError";
  }
}

export class GenerationLimitError extends RateLimited {
  constructor(message: string) {
    super({ message });
    this.name = "GenerationLimitError";
  }
}

export class UpdateRequiredError extends Unavailable {
  constructor(message: string) {
    super({ message });
    this.name = "UpdateRequiredError";
  }
}

function parseCompletionErrorDetail(detail: string | undefined): { code?: string; error?: string } {
  if (!detail) return {};
  try {
    return JSON.parse(detail) as { code?: string; error?: string };
  } catch {
    return {};
  }
}

export function toUserFacingError(error: unknown): Error {
  if (error instanceof PluginError) return error;
  if (error instanceof PluginLimitExceededError) return new GenerationLimitError(error.serverMessage);
  if (error instanceof PluginPlanRequiredError) return new Unauthorized({ message: error.serverMessage });
  if (error instanceof MaintenanceModeError) return new Unavailable({ message: maintenanceMessage });
  if (isTransientConnectionError(error)) return new Unavailable({ message: "Не удалось подключиться к серверу. Повторите запрос." });
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (raw.includes("ABUSE_BLOCKED")) return new BadArguments({ message: "Запрос отклонён фильтром безопасности." });
  if (raw.includes("Войдите через Google")) return new Unauthorized({ message: "Войдите через Google на вкладке PrimeAI" });
  if (planRequiredPattern.test(raw)) {
    const detail = raw.split(":").slice(1).join(":").trim();
    return new Unauthorized({ message: detail || "Модель доступна только по платной подписке." });
  }
  if (pluginLimitPattern.test(raw) || generationLimitPattern.test(raw)) {
    const detail = raw.split(":").slice(1).join(":").trim();
    return new GenerationLimitError(detail || "Лимит исчерпан. Повторите позже.");
  }
  if (modelUnavailablePattern.test(raw)) return new Unavailable({ message: "Модель недоступна. Выберите другую модель." });
  const routingMessage = routingErrorMessage(raw);
  if (routingMessage) return raw.includes("ROUTING_TIMEOUT") ? new Timeout({ message: routingMessage }) : new Unavailable({ message: routingMessage });
  if (error instanceof CompletionError) {
    const parsed = parseCompletionErrorDetail(error.detail);
    if (error.status === 400) return new BadArguments({ message: "Некорректные параметры запроса." });
    if (error.status === 403 && parsed.code === "PLAN_REQUIRED") {
      return new Unauthorized({ message: parsed.error || "Модель доступна только по платной подписке." });
    }
    if (error.status === 401 || error.status === 403) return new Unauthorized({ message: parsed.error || "Не удалось авторизоваться на сервере." });
    if (error.status === 429) return new RateLimited({ message: parsed.error || "Превышен лимит запросов. Повторите позже." });
    if (error.status === 504) return new Timeout({ message: "Не удалось дождаться ответа провайдера. Повторите запрос." });
    return new Unavailable({ message: "Провайдер временно недоступен. Повторите запрос." });
  }
  return new Error(genericErrorMessage);
}
