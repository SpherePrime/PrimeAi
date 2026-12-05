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
  startPayment: (plan: UiBillingPlan, method: UiPaymentMethod) => Promise<UiCheckoutState>;
  pollState: () => Promise<UiCheckoutState>;
  cancelPayment: () => Promise<unknown>;
  openLink: () => Promise<unknown>;
  onPaidSuccess: () => Promise<void>;
}

export function createCheckoutController(deps: CheckoutControllerDeps) {
  const modal = document.querySelector<HTMLElement>("#checkout")!;
  const titleEl = document.querySelector<HTMLElement>("#checkout-title")!;
  const planEl = document.querySelector<HTMLElement>("#checkout-plan")!;
  const amountEl = document.querySelector<HTMLElement>("#checkout-amount")!;
  const bodyEl = document.querySelector<HTMLElement>("#checkout-body")!;
  const closeBtn = document.querySelector<HTMLButtonElement>("#checkout-close")!;
  const scrim = modal.querySelector<HTMLElement>(".pv-modal-scrim")!;

  let currentPlan: UiBillingPlan | null = null;
  let currentBalance = 0;
  let pollTimer = 0;

  function stopPoll(): void {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = 0;
    }
  }

  function close(): void {
    stopPoll();
    modal.hidden = true;
    currentPlan = null;
    void deps.cancelPayment().catch(() => {});
  }

  function formatRub(amount: number): string {
    return Number.isInteger(amount) ? `${amount.toLocaleString("ru-RU")} ₽` : `${amount.toFixed(2)} ₽`;
  }

  function renderMethodPicker(plan: UiBillingPlan, balance: number): void {
    titleEl.textContent = "Способ оплаты";
    planEl.textContent = plan.name;
    amountEl.textContent = formatRub(plan.priceMonthly);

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

      const copy = document.createElement("span");
      copy.className = "pv-pay-method-copy";
      const strong = document.createElement("strong");
      strong.textContent = label;
      const small = document.createElement("small");
      small.textContent = hint;
      copy.append(strong, small);

      const arrow = document.createElement("span");
      arrow.textContent = "→";

      btn.append(copy, arrow);
      btn.addEventListener("click", () => {
        void beginPayment(plan, method);
      });
      methods.append(btn);
    };

    const tooCheapForCashera = plan.priceMonthly < 10;
    addOption(
      "sbp",
      "СБП · Быстрый платёж",
      tooCheapForCashera ? "Доступно от 10 ₽" : "QR-код или ссылка банка без комиссии",
      tooCheapForCashera,
    );
    addOption(
      "crypto",
      "Криптовалюта",
      tooCheapForCashera ? "Доступно от 10 ₽" : "Оплата по счёту в браузере",
      tooCheapForCashera,
    );
    const enoughBalance = balance >= plan.priceMonthly;
    addOption(
      "balance",
      `С баланса аккаунта (${formatRub(balance)})`,
      enoughBalance ? "Мгновенная активация без перехода в браузер" : "Недостаточно средств на балансе",
      !enoughBalance,
    );

    bodyEl.replaceChildren(methods);
  }

  function renderCheckoutState(state: UiCheckoutState): void {
    if (!state.active && state.step === "idle") {
      close();
      return;
    }

    planEl.textContent = state.planName || currentPlan?.name || "Подписка";
    amountEl.textContent = formatRub(state.amount || currentPlan?.priceMonthly || 0);

    const step = document.createElement("div");
    step.className = "pv-step";

    if (state.step === "loading") {
      titleEl.textContent = "Подготовка платежа";
      const spin = document.createElement("div");
      spin.className = "pv-spinner";
      const text = document.createElement("p");
      text.className = "pv-sub";
      text.textContent = "Создаём счёт и запрашиваем реквизиты…";
      step.append(spin, text);
      bodyEl.replaceChildren(step);
      return;
    }

    if (state.step === "pending") {
      titleEl.textContent = state.method === "crypto" ? "Оплата криптовалютой" : "Оплата по СБП";
      if (state.qrCodeDataUrl) {
        const img = document.createElement("img");
        img.className = "pv-qr";
        img.alt = "QR-код для оплаты";
        img.src = state.qrCodeDataUrl;
        step.append(img);
      }
      if (state.paymentUrl) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "pv-btn-primary";
        openBtn.textContent = "Открыть страницу оплаты в браузере →";
        openBtn.addEventListener("click", () => { void deps.openLink(); });
        step.append(openBtn);
      }
      const wait = document.createElement("div");
      wait.className = "pv-wait";
      const pulse = document.createElement("span");
      pulse.className = "pv-pulse";
      const waitText = document.createElement("span");
      waitText.textContent = "Ожидаем подтверждение оплаты…";
      wait.append(pulse, waitText);
      step.append(wait);
      bodyEl.replaceChildren(step);
      return;
    }

    if (state.step === "paid") {
      stopPoll();
      titleEl.textContent = "Подписка активирована";
      const mark = document.createElement("div");
      mark.className = "pv-check-mark";
      mark.textContent = "✓";
      const text = document.createElement("p");
      text.className = "pv-sub";
      text.textContent = `Тариф «${state.planName}» успешно подключён, лимиты обновлены.`;
      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "pv-btn-primary";
      doneBtn.textContent = "К лимитам →";
      doneBtn.addEventListener("click", () => {
        stopPoll();
        modal.hidden = true;
        currentPlan = null;
        void deps.cancelPayment().catch(() => {});
        void deps.onPaidSuccess();
      });
      step.append(mark, text, doneBtn);
      bodyEl.replaceChildren(step);
      return;
    }

    stopPoll();
    titleEl.textContent = "Не удалось оплатить";
    const errText = document.createElement("p");
    errText.className = "pv-sub";
    errText.textContent = state.errorMessage || "Платёж отменён или истёк.";
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "pv-btn-ghost";
    retryBtn.textContent = "Выбрать другой способ";
    retryBtn.addEventListener("click", () => {
      if (currentPlan) {
        renderMethodPicker(currentPlan, currentBalance);
      } else {
        close();
      }
    });
    step.append(errText, retryBtn);
    bodyEl.replaceChildren(step);
  }

  async function beginPayment(plan: UiBillingPlan, method: UiPaymentMethod): Promise<void> {
    stopPoll();
    renderCheckoutState({
      active: true,
      step: "loading",
      planId: plan.id,
      planName: plan.name,
      method,
      amount: plan.priceMonthly,
      orderId: "",
      paymentUrl: null,
      qrCodeDataUrl: null,
      qrText: null,
      errorMessage: "",
      expiresAt: null,
    });

    const started = await deps.startPayment(plan, method);
    renderCheckoutState(started);

    if (started.step === "loading" || started.step === "pending") {
      pollTimer = window.setInterval(() => {
        void deps.pollState().then((next) => {
          if (modal.hidden) return;
          renderCheckoutState(next);
        }).catch(() => {});
      }, 2000);
    }
  }

  closeBtn.addEventListener("click", close);
  scrim.addEventListener("click", close);

  return {
    open(plan: UiBillingPlan, balance: number) {
      stopPoll();
      currentPlan = plan;
      currentBalance = balance;
      modal.hidden = false;
      renderMethodPicker(plan, balance);
    },
    close,
  };
}
