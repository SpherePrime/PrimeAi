import type { PluginBillingTerm } from "../src/types";
import { checkoutTerms, formatTermPrice, renderTermOptions } from "./checkout-terms";
import { formatRub, renderPlanPrice } from "./plan-price";
import type { UiBillingPlan } from "./plans-view";

export type UiPaymentMethod = "sbp" | "crypto" | "balance";

export interface UiCheckoutState {
  active: boolean;
  step: "idle" | "loading" | "pending" | "paid" | "failed" | "error";
  planId: string;
  planName: string;
  method: UiPaymentMethod;
  amount: number;
  orderId: string;
  paymentUrl: string | null;
  qrCodeDataUrl: string | null;
  qrText?: string | null;
  errorMessage: string;
  expiresAt: string | null;
}

export interface CheckoutControllerDeps {
  startPayment: (plan: UiBillingPlan, method: UiPaymentMethod, months: number) => Promise<UiCheckoutState>;
  pollState: () => Promise<UiCheckoutState>;
  cancelPayment: () => Promise<unknown>;
  openLink: () => Promise<unknown>;
  onPaidSuccess: (tokens: boolean) => Promise<void>;
}

function createPayIcon(method: UiPaymentMethod): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = `pv-pay-icon is-${method}`;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");

  if (method === "sbp") {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M13 2 3 14h9l-1 8 10-12h-9l1-8z");
    svg.append(path);
  } else if (method === "crypto") {
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "9");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M12 7v10M9 9.5h4.5a2 2 0 0 1 0 4H9h5a2 2 0 0 1 0 4H9");
    svg.append(circle, path);
  } else {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "6");
    rect.setAttribute("width", "18");
    rect.setAttribute("height", "13");
    rect.setAttribute("rx", "3");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M3 10h18M16 14h2");
    svg.append(rect, path);
  }

  wrap.append(svg);
  return wrap;
}

function createAnimatedCheckMark(): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "pv-check-mark";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M5 13l4 4L19 7");
  svg.append(path);
  wrap.append(svg);
  return wrap;
}

export function createCheckoutController(deps: CheckoutControllerDeps) {
  const modal = document.querySelector<HTMLElement>("#checkout")!;
  const titleEl = document.querySelector<HTMLElement>("#checkout-title")!;
  const planEl = document.querySelector<HTMLElement>("#checkout-plan")!;
  const amountEl = document.querySelector<HTMLElement>("#checkout-amount")!;
  const bodyEl = document.querySelector<HTMLElement>("#checkout-body")!;
  const closeBtn = document.querySelector<HTMLButtonElement>("#checkout-close")!;
  const scrim = modal.querySelector<HTMLElement>(".pv-modal-scrim")!;

  const termsEl = document.querySelector<HTMLElement>("#checkout-terms")!;
  let terms: PluginBillingTerm[] = [];
  let selectedTerm: PluginBillingTerm;
  let currentPlan: UiBillingPlan | null = null;
  let currentBalance = 0;
  let pollTimer = 0;
  let lastRenderKey = "";

  function stopPoll(): void {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = 0;
    }
  }

  function close(): void {
    stopPoll();
    lastRenderKey = "";
    modal.hidden = true;
    currentPlan = null;
    void deps.cancelPayment().catch(() => {});
  }

  function setSummary(planTitle: string, amount: number): void {
    const left = document.createElement("div");
    left.className = "pv-checkout-summary-left";
    const kicker = document.createElement("span");
    kicker.className = "pv-checkout-summary-kicker";
    const tokens = currentPlan?.id === "tokens";
    kicker.textContent = tokens ? "API-токены" : `Подписка · ${selectedTerm.months} мес.`;
    const name = document.createElement("span");
    name.textContent = planTitle;
    left.append(kicker, name);
    planEl.replaceChildren(left);
    const price = formatTermPrice(currentPlan ?? { priceMonthly: amount }, selectedTerm, amount);
    renderPlanPrice(amountEl, price);
    if (price.monthly) {
      const monthly = document.createElement("small");
      monthly.textContent = `${price.monthly} / мес.`;
      left.append(monthly);
    }
    if (price.savings) {
      const savings = document.createElement("small");
      savings.className = "pv-term-savings";
      savings.textContent = `Экономия ${price.savings}`;
      left.append(savings);
    }
  }

  function renderMethodPicker(plan: UiBillingPlan, balance: number): void {
    titleEl.textContent = "Способ оплаты";
    const { amount } = selectedTerm;
    setSummary(plan.name, amount);
    if (termsEl.hidden && terms.length > 1) {
      renderTermOptions(termsEl, terms, selectedTerm, term => {
        selectedTerm = term;
        renderMethodPicker(plan, balance);
      });
    }

    const methods = document.createElement("div");
    methods.className = "pv-pay-methods";

    const addOption = (
      method: UiPaymentMethod,
      label: string,
      hint: string,
      disabled = false,
    ) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pv-pay-method";
      btn.disabled = disabled;

      const left = document.createElement("span");
      left.className = "pv-pay-method-left";
      const icon = createPayIcon(method);

      const copy = document.createElement("span");
      copy.className = "pv-pay-method-copy";
      const title = document.createElement("span");
      title.className = "pv-pay-method-title";
      title.textContent = label;
      const sub = document.createElement("span");
      sub.className = "pv-pay-method-sub";
      sub.textContent = hint;
      copy.append(title, sub);
      left.append(icon, copy);

      const arrow = document.createElement("span");
      arrow.className = "pv-pay-arrow";
      arrow.textContent = "→";

      btn.append(left, arrow);
      btn.addEventListener("click", () => {
        void beginPayment(plan, method);
      });
      methods.append(btn);
    };

    const tooCheapForCashera = amount < 10;
    addOption(
      "sbp",
      "СБП · Быстрый платёж",
      tooCheapForCashera ? "Доступно от 10 ₽" : "QR-код или приложение банка без комиссии",
      tooCheapForCashera,
    );
    addOption(
      "crypto",
      "Криптовалюта",
      tooCheapForCashera ? "Доступно от 10 ₽" : "USDT, TON, BTC и др. по счёту",
      tooCheapForCashera,
    );
    const enoughBalance = balance >= amount;
    const shortfall = Math.max(0, amount - balance);
    addOption(
      "balance",
      `С баланса аккаунта (${formatRub(balance)})`,
      enoughBalance
        ? "Мгновенная активация без перехода в браузер"
        : `Недостаточно средств · не хватает ${formatRub(shortfall)}`,
      !enoughBalance,
    );

    bodyEl.replaceChildren(methods);
  }

  function renderCheckoutState(state: UiCheckoutState): void {
    if (!state.active && state.step === "idle") {
      close();
      return;
    }

    const renderKey = `${state.step}|${state.amount}|${state.orderId}|${state.qrCodeDataUrl ?? ""}|${state.paymentUrl ?? ""}|${state.errorMessage ?? ""}`;
    if (state.step === "pending" && renderKey === lastRenderKey) {
      return;
    }
    lastRenderKey = renderKey;

    termsEl.hidden = true;
    setSummary(
      state.planName || currentPlan?.name || "Подписка",
      state.amount || selectedTerm.amount,
    );

    if (state.step === "loading") {
      titleEl.textContent = "Подготовка платежа";
      const box = document.createElement("div");
      box.className = "pv-loader-box";
      const spin = document.createElement("div");
      spin.className = "pv-spinner";
      const text = document.createElement("p");
      text.className = "pv-sub";
      text.textContent = "Создаём счёт и запрашиваем реквизиты…";
      box.append(spin, text);
      bodyEl.replaceChildren(box);
      return;
    }

    if (state.step === "pending") {
      titleEl.textContent = state.method === "crypto" ? "Оплата криптовалютой" : "Оплата по СБП";
      const wrap = document.createElement("div");

      if (state.qrCodeDataUrl) {
        const qrWrap = document.createElement("div");
        qrWrap.className = "pv-qr-wrap";
        const qrBox = document.createElement("div");
        qrBox.className = "pv-qr-box";
        const img = document.createElement("img");
        img.className = "pv-qr";
        img.alt = "QR-код для оплаты";
        img.src = state.qrCodeDataUrl;
        qrBox.append(img);
        const hint = document.createElement("p");
        hint.className = "pv-qr-hint";
        hint.textContent = "Наведите камеру или приложение банка на QR-код";
        qrWrap.append(qrBox, hint);
        wrap.append(qrWrap);
      }

      const actions = document.createElement("div");
      actions.className = "pv-checkout-actions";

      if (state.paymentUrl) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "pv-btn-primary";
        openBtn.textContent = "Открыть страницу оплаты в браузере →";
        openBtn.addEventListener("click", () => { void deps.openLink(); });
        actions.append(openBtn);
      }

      const copyValue = state.paymentUrl || state.qrText || "";
      if (copyValue && navigator.clipboard) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "pv-btn-secondary";
        copyBtn.textContent = "Скопировать ссылку на оплату";
        copyBtn.addEventListener("click", () => {
          void navigator.clipboard.writeText(copyValue).then(() => {
            copyBtn.textContent = "Ссылка скопирована ✓";
            window.setTimeout(() => {
              copyBtn.textContent = "Скопировать ссылку на оплату";
            }, 2000);
          }).catch(() => {});
        });
        actions.append(copyBtn);
      }

      if (actions.childElementCount > 0) wrap.append(actions);

      const wait = document.createElement("div");
      wait.className = "pv-wait";
      const dot = document.createElement("span");
      dot.className = "pv-wait-dot";
      const waitText = document.createElement("span");
      waitText.textContent = "Ожидаем подтверждение оплаты…";
      wait.append(dot, waitText);
      wrap.append(wait);

      bodyEl.replaceChildren(wrap);
      return;
    }

    if (state.step === "paid") {
      stopPoll();
      const tokens = currentPlan?.id === "tokens";
      titleEl.textContent = tokens ? "Баланс пополнен" : "Подписка активирована";
      const box = document.createElement("div");
      box.className = "pv-paid-box";
      const mark = createAnimatedCheckMark();
      const text = document.createElement("p");
      text.className = "pv-sub";
      text.textContent = tokens ? "API-токены зачислены на баланс." : `Тариф «${state.planName}» успешно подключён, лимиты обновлены.`;
      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "pv-btn-primary";
      doneBtn.textContent = tokens ? "Готово" : "Перейти к лимитам →";
      doneBtn.addEventListener("click", () => {
        stopPoll();
        modal.hidden = true;
        currentPlan = null;
        void deps.cancelPayment().catch(() => {});
        void deps.onPaidSuccess(tokens);
      });
      box.append(mark, text, doneBtn);
      bodyEl.replaceChildren(box);
      return;
    }

    stopPoll();
    titleEl.textContent = "Не удалось оплатить";
    const box = document.createElement("div");
    box.className = "pv-paid-box";
    const errText = document.createElement("p");
    errText.className = "pv-sub";
    errText.textContent = state.errorMessage || "Платёж отменён или истёк.";
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "pv-btn-secondary";
    retryBtn.textContent = "Выбрать другой способ оплаты";
    retryBtn.addEventListener("click", () => {
      if (currentPlan) renderMethodPicker(currentPlan, currentBalance);
      else close();
    });
    box.append(errText, retryBtn);
    bodyEl.replaceChildren(box);
  }

  async function beginPayment(plan: UiBillingPlan, method: UiPaymentMethod): Promise<void> {
    stopPoll();
    renderCheckoutState({
      active: true,
      step: "loading",
      planId: plan.id,
      planName: plan.name,
      method,
      amount: selectedTerm.amount,
      orderId: "",
      paymentUrl: null,
      qrCodeDataUrl: null,
      qrText: null,
      errorMessage: "",
      expiresAt: null,
    });

    const term = selectedTerm;
    try {
      const started = await deps.startPayment(plan, method, term.months);
      if (modal.hidden || selectedTerm !== term || currentPlan !== plan) return;
      renderCheckoutState(started);
      if (started.step === "loading" || started.step === "pending") {
        pollTimer = window.setInterval(() => {
          void deps.pollState().then((next) => {
            if (modal.hidden || selectedTerm !== term || currentPlan !== plan) return;
            renderCheckoutState(next);
          }).catch(() => {});
        }, 2000);
      }
    } catch (error) {
      if (modal.hidden || selectedTerm !== term || currentPlan !== plan) return;
      renderCheckoutState({
        active: true,
        step: "error",
        planId: plan.id,
        planName: plan.name,
        method,
        amount: selectedTerm.amount,
        orderId: "",
        paymentUrl: null,
        qrCodeDataUrl: null,
        qrText: null,
        errorMessage: error instanceof Error ? error.message : "Ошибка при создании платежа",
        expiresAt: null,
      });
    }
  }

  closeBtn.addEventListener("click", close);
  scrim.addEventListener("click", close);

  return {
    open(plan: UiBillingPlan, balance: number) {
      stopPoll();
      lastRenderKey = "";
      currentPlan = plan;
      terms = checkoutTerms(plan);
      selectedTerm = terms[0];
      termsEl.hidden = true;
      currentBalance = balance;
      modal.hidden = false;
      renderMethodPicker(plan, balance);
    },
    close,
  };
}
