import { mountLimitTransfer } from "./limit-transfer";
import { mountAccount } from "./account";

import { createCheckoutController, type UiCheckoutState, type UiPaymentMethod } from "./checkout-view";
import { createInstallController } from "./install-view";
import { formatTokenAmount, renderLimitsCard, type UiLimitsSnapshot } from "./limits-view";
import { ModelPicker, type ModelOption } from "./model-picker";
import { swapText } from "./motion";
import { buildTokenTopupSection, renderPlansView, type UiBillingOverview, type UiBillingPlan, type UiTokenBillingConfig } from "./plans-view";
import { watchTheme } from "./theme";
import { mountLive } from "./live-view";
import { russianLocale } from "./steam-status";
import { mountSteam } from "./steam-view";
import { setWinterDecor } from "./winter-decor";

interface AstraBridge {
  callBackend(method: string, params: Record<string, unknown>): Promise<unknown>;
  onThemeChange?: (callback: () => void) => unknown;
}

interface PublicModel {
  id: string;
  name: string;
  kind?: string;
  supportsVision?: boolean;
  locked?: boolean;
  planLabel?: string | null;
  tokenMultiplier?: number;
  imageGenerationTokens?: number;
}

interface PingResult {
  ok: boolean;
  latencyMs: number;
  modelId: string;
}

interface UiState {
  newYearMode: boolean;
  selectedModelId: string;
  imageModelId: string;
  videoModelId: string;
  strictModel: boolean;
  conciseResponses: boolean;
  automaticModelId: string;
  models: PublicModel[];
  imageModels: PublicModel[];
  videoModels: PublicModel[];
  limits?: UiLimitsSnapshot | null;
  openPlansRequested?: boolean;
  connected: boolean;
  lastRoute: { providerName: string; modelId: string; substituted: boolean } | null;
  lastPing: PingResult | null;
  lastError: string;
  currentVersion?: string;
  latestVersion?: string;
  updateAvailable?: boolean;
  updateMessage?: string;
}

declare global {
  interface Window {
    astra?: AstraBridge;
  }
}

function getElements() {
  return {
    status: document.querySelector<HTMLElement>("#status")!,
    availability: document.querySelector<HTMLElement>("#availability")!,
    route: document.querySelector<HTMLElement>("#route")!,
    ping: document.querySelector<HTMLElement>("#ping")!,
    error: document.querySelector<HTMLElement>("#error")!,
    toast: document.querySelector<HTMLElement>("#toast")!,
    conciseResponses: document.querySelector<HTMLInputElement>("#concise-responses")!,
    pingModel: document.querySelector<HTMLButtonElement>("#ping-model")!,
    workspaceView: document.querySelector<HTMLElement>("#view-workspace")!,
    plansView: document.querySelector<HTMLElement>("#view-plans")!,
    openPlansBtn: document.querySelector<HTMLButtonElement>("#btn-open-plans")!,
    topPlanLabel: document.querySelector<HTMLElement>("#top-plan-label")!,
    limitsPlanBadge: document.querySelector<HTMLElement>("#limits-plan-badge")!,
    limitsWindows: document.querySelector<HTMLElement>("#limits-windows")!,
    limitsFooter: document.querySelector<HTMLElement>("#limits-footer")!,
    limitsRefreshBtn: document.querySelector<HTMLButtonElement>("#limits-refresh")!,
    limitsUpgradeBtn: document.querySelector<HTMLButtonElement>("#limits-upgrade")!,
    plansBackBtn: document.querySelector<HTMLButtonElement>("#plans-back")!,
    plansBalance: document.querySelector<HTMLElement>("#plans-balance")!,
    plansCurrent: document.querySelector<HTMLElement>("#plans-current")!,
    plansList: document.querySelector<HTMLElement>("#plans-list")!,
  };
}

async function callRaw<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const bridge = window.astra;
  if (!bridge || typeof bridge.callBackend !== "function") {
    throw new Error("Мост Astra не загрузился. Перезапустите плагин.");
  }
  const raw = await bridge.callBackend(method, params);
  if (typeof raw === "string") {
    return raw.trim() ? JSON.parse(raw) as T : ({} as T);
  }
  return raw as T;
}

function call(method: string, params: Record<string, unknown> = {}): Promise<UiState> {
  return callRaw<UiState>(method, params);
}

let toastTimer = 0;
let stateCache: UiState | null = null;
let chatPicker: ModelPicker;
let imagePicker: ModelPicker;
let videoPicker: ModelPicker;
let billingCache: UiBillingOverview | null = null;
let checkoutController: ReturnType<typeof createCheckoutController> | null = null;
let installController: ReturnType<typeof createInstallController> | null = null;

function showToast(message: string, bad = false) {
  const { toast } = getElements();
  toast.textContent = message;
  toast.className = "toast show" + (bad ? " bad" : "");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toast.className = "toast"; }, 3000);
}

function toModelOption(model: PublicModel, mode: "text" | "image" | "video", automaticModelId: string): ModelOption {
  const isAuto = model.id === automaticModelId;
  let badge: string | undefined;
  let badgeTone: ModelOption["badgeTone"];
  if (!isAuto) {
    if (mode === "image") {
      const tokens = typeof model.imageGenerationTokens === "number" && model.imageGenerationTokens >= 0 ? model.imageGenerationTokens : 0;
      badge = tokens > 0 ? `${formatTokenAmount(tokens)} кред.` : "0 кред.";
      badgeTone = tokens > 0 ? "normal" : "cheap";
    } else if (mode === "text") {
      const mult = typeof model.tokenMultiplier === "number" && model.tokenMultiplier > 0 ? model.tokenMultiplier : 1;
      badge = `×${mult}`;
      badgeTone = mult < 1 ? "cheap" : mult > 1 ? "heavy" : "normal";
    }
  }
  return {
    id: model.id,
    name: isAuto ? "Автоматически" : model.name,
    isAuto,
    subtitle: isAuto ? "Наилучшая доступная модель" : undefined,
    supportsVision: model.supportsVision === true,
    locked: model.locked === true,
    planLabel: model.planLabel ?? null,
    badge,
    badgeTone,
  };
}

function isSpecificModelSelected(state: UiState): boolean {
  return Boolean(state.selectedModelId) && state.selectedModelId !== state.automaticModelId;
}

function checkModelPing(): void {
  if (!stateCache || !isSpecificModelSelected(stateCache)) return;
  void run("pingModel", { modelId: stateCache.selectedModelId }).then((state) => {
    const ping = state?.lastPing;
    if (ping) showToast(ping.ok ? `Пинг: ${ping.latencyMs} мс` : "Недоступна", !ping.ok);
  });
}

function pingDisplayName(state: UiState, modelId: string): string {
  if (!modelId) return "";
  const model = state.models.find((item) => item.id === modelId);
  if (model) return model.name;
  if (modelId === state.automaticModelId) return "Автоматически";
  return modelId;
}

function formatPing(state: UiState): string {
  const ping = state.lastPing;
  if (!ping) return "";
  if (!ping.ok) return "Недоступна";
  const modelName = pingDisplayName(state, ping.modelId);
  return `Пинг: ${ping.latencyMs} мс${modelName ? ` · ${modelName}` : ""}`;
}

function render(state: UiState): void {
  setWinterDecor(state.newYearMode === true);
  stateCache = state;
  const {
    status,
    availability,
    route,
    error,
    conciseResponses,
    ping,
    pingModel,
    topPlanLabel,
    limitsPlanBadge,
    limitsWindows,
    limitsFooter,
  } = getElements();
  if (state.updateAvailable) {
    status.textContent = "Нужно обновление";
    status.className = "badge";
  } else {
    status.textContent = state.connected ? "Онлайн" : "Нет связи";
    status.className = state.connected ? "badge ok" : "badge";
  }
  document.body.dataset.pvOnline = String(state.connected);
  chatPicker.setModels(state.models.map((m) => toModelOption(m, "text", state.automaticModelId)), state.selectedModelId);
  imagePicker.setModels(state.imageModels.map((m) => toModelOption(m, "image", state.automaticModelId)), state.imageModelId);
  videoPicker.setModels(state.videoModels.map((m) => toModelOption(m, "video", state.automaticModelId)), state.videoModelId);
  document.getElementById("image-section")!.hidden = state.imageModels.length === 0;
  document.getElementById("video-section")!.hidden = state.videoModels.length === 0;
  conciseResponses.checked = state.conciseResponses !== false;
  availability.textContent =
    state.models.length || state.imageModels.length || state.videoModels.length
      ? "Список обновляется автоматически"
      : "Доступных моделей нет";
  swapText(route, state.lastRoute
    ? pingDisplayName(state, state.lastRoute.modelId)
    : "Пока нет завершённых запросов");
  swapText(ping, formatPing(state));
  swapText(document.getElementById("model-count")!, String(state.models.filter(model => model.id !== state.automaticModelId).length + state.imageModels.length + state.videoModels.length));
  swapText(document.getElementById("routing-mode")!, isSpecificModelSelected(state) ? "Ручной" : "Автоматический");
  swapText(document.getElementById("response-mode")!, state.conciseResponses !== false ? "Кратко и по делу" : "По необходимости");
  const specificModelSelected = Boolean(state.selectedModelId) && state.selectedModelId !== state.automaticModelId;
  pingModel.disabled = !specificModelSelected || pingModel.dataset.busy === "true";
  error.textContent = state.updateAvailable ? (state.updateMessage || state.lastError) : state.lastError;
  renderLimitsCard(state.limits ?? null, {
    planBadge: limitsPlanBadge,
    topPlanChip: topPlanLabel,
    windowsContainer: limitsWindows,
    footerNote: limitsFooter,
  }, () => { void openPlansView(); });
}

async function run(method: string, params: Record<string, unknown> = {}, successMessage?: string): Promise<UiState | null> {
  const actionIds: Record<string, string> = { refreshModels: "refresh", pingModel: "ping-model", testConnection: "test" };
  const action = document.getElementById(actionIds[method] ?? "") as HTMLButtonElement | null;
  if (action?.dataset.busy === "true") return null;
  if (action) {
    action.dataset.busy = "true";
    action.disabled = true;
    action.classList.add("is-busy");
    action.setAttribute("aria-busy", "true");
  }
  const { error } = getElements();
  error.textContent = "";
  try {
    const state = await call(method, params);
    stateCache = state;
    render(state);
    if (successMessage) showToast(successMessage);
    return state;
  } catch (failure) {
    const msg = failure instanceof Error ? failure.message : "Ошибка";
    error.textContent = msg;
    showToast(msg, true);
    return null;
  } finally {
    if (action) {
      delete action.dataset.busy;
      action.classList.remove("is-busy");
      action.removeAttribute("aria-busy");
      action.disabled = method === "pingModel" && (!stateCache || !isSpecificModelSelected(stateCache));
    }
  }
}

function showWorkspaceView(): void {
  const { workspaceView, plansView } = getElements();
  plansView.hidden = true;
  workspaceView.hidden = false;
}

async function openPlansView(): Promise<void> {
  const { workspaceView, plansView, plansBalance, plansCurrent, plansList } = getElements();
  workspaceView.hidden = true;
  plansView.hidden = false;
  plansList.innerHTML = "";
  const loadingMsg = document.createElement("div");
  loadingMsg.className = "pv-plans-empty";
  loadingMsg.textContent = "Загрузка тарифов PrimeAI…";
  plansList.append(loadingMsg);

  try {
    const overview = await callRaw<UiBillingOverview>("getBilling");
    billingCache = overview;
    renderPlansView(
      overview,
      { balanceEl: plansBalance, currentSubEl: plansCurrent, listEl: plansList },
      (plan: UiBillingPlan) => {
        checkoutController?.open(plan, billingCache?.balance ?? 0);
      },
      (app) => {
        void installController?.start(app);
      },
    );
  } catch (failure) {
    const msg = failure instanceof Error ? failure.message : "Не удалось загрузить тарифы";
    const errBox = document.createElement("div");
    errBox.className = "pv-plans-empty";
    errBox.textContent = msg;
    plansList.replaceChildren(errBox);
    showToast(msg, true);
  }
}

async function refreshLimitsNow(announce = false): Promise<void> {
  const { limitsRefreshBtn, limitsPlanBadge, topPlanLabel, limitsWindows, limitsFooter } = getElements();
  if (limitsRefreshBtn.dataset.busy === "true") return;
  limitsRefreshBtn.dataset.busy = "true";
  limitsRefreshBtn.disabled = true;
  try {
    const snapshot = await callRaw<UiLimitsSnapshot | null>("getLimits");
    if (stateCache) {
      stateCache = { ...stateCache, limits: snapshot };
    }
    renderLimitsCard(snapshot, {
      planBadge: limitsPlanBadge,
      topPlanChip: topPlanLabel,
      windowsContainer: limitsWindows,
      footerNote: limitsFooter,
    }, () => { void openPlansView(); });
    if (announce) showToast("Лимиты обновлены");
  } catch (failure) {
    if (announce) showToast(failure instanceof Error ? failure.message : "Не удалось обновить лимиты", true);
  } finally {
    delete limitsRefreshBtn.dataset.busy;
    limitsRefreshBtn.disabled = false;
  }
}

function openLockedModelModal(model: ModelOption): void {
  const modal = document.getElementById("locked-model-modal");
  const modelEl = document.getElementById("locked-modal-model");
  const planEl = document.getElementById("locked-modal-plan");
  const titleEl = document.getElementById("locked-modal-title");
  const descEl = document.getElementById("locked-modal-desc");
  if (!modal || !modelEl || !planEl || !titleEl || !descEl) return;

  const planLabel = model.planLabel?.trim() || "платной подписки";
  modelEl.textContent = model.name;
  planEl.textContent = model.planLabel ? `Тариф ${model.planLabel}` : "По подписке";
  titleEl.textContent = model.planLabel ? `Модель доступна с тарифа ${model.planLabel}` : "Модель доступна по подписке";
  descEl.replaceChildren();
  descEl.append("Модель ");
  const bModel = document.createElement("b");
  bModel.textContent = model.name;
  descEl.append(bModel, " входит в подписку ");
  const bPlan = document.createElement("b");
  bPlan.textContent = planLabel;
  descEl.append(bPlan, ". Оформите или обновите тариф — доступ откроется сразу после оплаты.");
  modal.hidden = false;
}

async function loadTokenTopup(): Promise<void> {
  const body = document.getElementById("token-topup-body")!;
  body.textContent = "Загрузка цен…";
  try {
    const config = await callRaw<UiTokenBillingConfig>("getTokenBillingConfig");
    const statusEl = document.getElementById("home-token-status");
    if (statusEl) {
      statusEl.textContent = config.pricing.enabled === false
        ? "Продажа API-токенов временно отключена"
        : "Доступ ко всем моделям без подписки";
    }
    const widget = buildTokenTopupSection(config, (plan) => {
      checkoutController?.open(plan, config.balance ?? billingCache?.balance ?? 0);
    });
    if (stateCache?.limits?.tokenBalance == null) {
      document.getElementById("home-token-balance")!.textContent = config.tokenBalance.toLocaleString("ru-RU");
    }
    body.replaceChildren(widget);
  } catch (failure) {
    const msg = failure instanceof Error ? failure.message : "Не удалось загрузить цены токенов";
    const errEl = document.createElement("p");
    errEl.className = "pv-plans-empty";
    errEl.textContent = msg;
    const retry = document.createElement("button");
    retry.className = "ghost";
    retry.textContent = "Повторить";
    retry.onclick = () => void loadTokenTopup();
    body.replaceChildren(errEl, retry);
  }
}

function closeLockedModelModal(): void {
  const modal = document.getElementById("locked-model-modal");
  if (modal) modal.hidden = true;
}

function mountWebsite(locale?: string) {
  chatPicker = new ModelPicker(document.querySelector<HTMLElement>("#chat-picker")!, {
    onSelect: (modelId, modelName) => { void run("selectModel", { modelId }, `Выбрана модель: ${modelName}`); },
    onLockedClick: openLockedModelModal,
  });
  imagePicker = new ModelPicker(document.querySelector<HTMLElement>("#image-picker")!, {
    allowEmpty: true,
    emptyLabel: "Автоматически",
    onSelect: (modelId) => { void run("selectImageModel", { modelId }, modelId ? "Модель изображений выбрана" : "Выбор модели изображений снят"); },
    onLockedClick: openLockedModelModal,
  });
  videoPicker = new ModelPicker(document.querySelector<HTMLElement>("#video-picker")!, {
    allowEmpty: true,
    emptyLabel: "Автоматически",
    onSelect: (modelId) => { void run("selectVideoModel", { modelId }, modelId ? "Модель видео выбрана" : "Выбор модели видео снят"); },
    onLockedClick: openLockedModelModal,
  });

  checkoutController = createCheckoutController({
    startPayment: (plan: UiBillingPlan, method: UiPaymentMethod, months: number) =>
      callRaw<UiCheckoutState>("billingStart", {
        planId: plan.id,
        planName: plan.name,
        method,
        ...(plan.id === "tokens" ? { amountRub: plan.priceMonthly } : { months }),
      }),
    pollState: () => callRaw<UiCheckoutState>("billingState"),
    cancelPayment: () => callRaw("billingCancel"),
    openLink: () => callRaw("billingOpenLink"),
    onPaidSuccess: async (tokens) => {
      showWorkspaceView();
      await run("refreshModels");
      await refreshLimitsNow(false);
      if (tokens) void loadTokenTopup();
      showToast(tokens ? "Баланс API-токенов пополнен" : "Подписка активирована");
    },
  });
  installController = createInstallController({
    modalEl: document.getElementById("install-modal")!,
    titleEl: document.getElementById("install-title")!,
    versionEl: document.getElementById("install-version")!,
    bodyEl: document.getElementById("install-body")!,
    closeBtn: document.getElementById("install-close") as HTMLButtonElement,
    callBackend: callRaw,
  });

  const elements = getElements();
  elements.openPlansBtn.addEventListener("click", () => { void openPlansView(); });
  elements.limitsUpgradeBtn.addEventListener("click", () => { void openPlansView(); });
  elements.plansBackBtn.addEventListener("click", showWorkspaceView);
  elements.limitsRefreshBtn.addEventListener("click", () => { void refreshLimitsNow(true); });
  const live = document.querySelector<HTMLElement>(".live-panel")!;
  mountAccount(() => {
    mountLive(live, callRaw, !russianLocale(locale));
    void loadTokenTopup();
  }, () => live.replaceChildren());
  document.getElementById("locked-modal-close")?.addEventListener("click", closeLockedModelModal);
  document.getElementById("locked-modal-cancel")?.addEventListener("click", closeLockedModelModal);
  document.getElementById("locked-modal-scrim")?.addEventListener("click", closeLockedModelModal);
  document.getElementById("locked-modal-upgrade")?.addEventListener("click", () => {
    closeLockedModelModal();
    void openPlansView();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeLockedModelModal();
      installController?.close();
    }
  });

  document.querySelector("#refresh")!.addEventListener("click", () => { void run("refreshModels", {}, "Модели обновлены"); });
  const conciseResponses = elements.conciseResponses;
  conciseResponses.addEventListener("change", async () => {
    const previous = stateCache?.conciseResponses !== false;
    const enabled = conciseResponses.checked;
    conciseResponses.disabled = true;
    try {
      const saved = await run("setConciseResponses", { enabled }, enabled ? "Краткие ответы включены" : "Объём ответов определяется задачей");
      if (!saved) conciseResponses.checked = previous;
    } finally {
      conciseResponses.disabled = false;
    }
  });
  document.querySelector("#test")!.addEventListener("click", () => {
    void run("testConnection").then((state) => {
      if (!state) return;
      if (state.lastPing?.ok) {
        showToast("Сервер доступен");
      } else {
        showToast(state.lastError || "Сервер недоступен", true);
      }
    });
  });
  elements.pingModel.addEventListener("click", checkModelPing);
  mountLimitTransfer(async (direction) => {
    const result = await callRaw<{ ok?: boolean; error?: string }>("transferLimits", { direction });
    if (!result?.ok) throw new Error(result?.error || "Не удалось подтвердить перевод");
    showToast(direction === "to_desktop" ? "Лимиты переведены в Prime Desktop" : "Лимиты получены из Prime Desktop");
    await refreshLimitsNow();
  });
  const bridge = window.astra as (typeof window.astra & {
    on?: (name: string, cb: (payload: unknown) => void) => void;
    onBackendMessage?: (cb: (msg: { event?: string; type?: string; payload?: Record<string, unknown> }) => void) => void;
  }) | undefined;
  bridge?.on?.("open_primeai_plans", () => { void openPlansView(); });
  bridge?.onBackendMessage?.((msg) => {
    if (msg?.event === "open_primeai_plans" || msg?.type === "open_primeai_plans" || msg?.payload?.openPlans) {
      void openPlansView();
    }
  });

  void run("getState").then(state => {
    conciseResponses.disabled = !state;
    if (state?.openPlansRequested) void openPlansView();
    return run("refreshModels");
  }).then(state => {
    if (state) conciseResponses.disabled = false;
    return refreshLimitsNow(false);
  });
  const syncPendingNavigation = () => {
    if (!document.hidden && !conciseResponses.disabled) {
      void run("getState").then((state) => {
        if (state?.openPlansRequested) void openPlansView();
      });
    }
  };
  document.addEventListener("visibilitychange", syncPendingNavigation);
  window.addEventListener("focus", syncPendingNavigation);
  setInterval(() => {
    if (!document.hidden && !conciseResponses.disabled && !document.activeElement?.closest(".model-picker") && !document.querySelector('[data-busy="true"]')) {
      syncPendingNavigation();
    }
  }, 5_000);
}

async function start() {
  const startup = document.getElementById("startup")!;
  const website = document.querySelector<HTMLTemplateElement>("#website")!;
  startup.textContent = "PrimeAI…";
  const mode = await callRaw<{ distribution: string; locale?: string }>("getDistribution").catch(() => null);
  if (mode?.distribution === "website") {
    startup.remove();
    website.replaceWith(website.content);
    mountWebsite(mode.locale);
  } else if (mode?.distribution === "steam") {
    website.remove();
    mountSteam(startup, mode.locale, callRaw);
  } else {
    const ru = (mode?.locale || document.documentElement.lang).startsWith("ru");
    const retry = document.createElement("button");
    retry.className = "ghost";
    retry.textContent = ru ? "Повторить" : "Try again";
    retry.onclick = start;
    startup.replaceChildren(ru ? "Не удалось запустить PrimeAI." : "Could not start PrimeAI.", retry);
  }
}

function init() {
  watchTheme();
  void start();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

export {};
