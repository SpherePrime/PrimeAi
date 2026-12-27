import { openExternalUrl } from "./open-url.js";
import type { RouterClient } from "./router-client.js";
import type {
  BillingPaymentMethod,
  PluginBillingCheckoutView,
  PluginBillingOverview,
  PluginLimitsSnapshot,
  PluginTokenBillingConfig,
} from "./types.js";

function idleCheckout(): PluginBillingCheckoutView {
  return {
    active: false,
    step: "idle",
    planId: "",
    planName: "",
    method: "sbp",
    amount: 0,
    orderId: "",
    paymentUrl: null,
    qrCodeDataUrl: null,
    qrText: null,
    errorMessage: "",
    expiresAt: null,
  };
}

export class PluginBillingService {
  private flow = 0;
  private checkout: PluginBillingCheckoutView = idleCheckout();
  private pollTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly client: RouterClient,
    private readonly onPaid: (limits: PluginLimitsSnapshot | null | undefined) => Promise<void>,
  ) {}

  getPlansOverview(): Promise<PluginBillingOverview> {
    return this.client.getBillingPlans();
  }

  getTokenConfig(): Promise<PluginTokenBillingConfig> {
    return this.client.getTokenBillingConfig();
  }

  checkoutSnapshot(): PluginBillingCheckoutView {
    return { ...this.checkout };
  }

  cancelCheckout(): PluginBillingCheckoutView {
    ++this.flow;
    this.stopPolling();
    this.checkout = idleCheckout();
    return this.checkoutSnapshot();
  }

  openPaymentUrl(): { ok: boolean; message?: string } {
    const url = this.checkout.paymentUrl;
    if (!url) return { ok: false, message: "Ссылка оплаты недоступна" };
    openExternalUrl(url);
    return { ok: true };
  }

  async startCheckout(
    planId: string,
    planName: string,
    method: BillingPaymentMethod,
    months = 1,
  ): Promise<PluginBillingCheckoutView> {
    const flow = ++this.flow;
    this.stopPolling();
    this.checkout = {
      active: true,
      step: "loading",
      planId,
      planName,
      method,
      amount: 0,
      orderId: "",
      paymentUrl: null,
      qrCodeDataUrl: null,
      qrText: null,
      errorMessage: "",
      expiresAt: null,
    };

    try {
      const created = await this.client.createBillingCheckout(planId, method, months);
      if (flow !== this.flow) return this.checkoutSnapshot();

      if (created.status === "success") {
        this.checkout = {
          ...this.checkout,
          step: "paid",
          orderId: created.orderId,
          amount: created.amount,
          planName: created.planName || planName,
          expiresAt: created.expiresAt ?? null,
        };
        await this.onPaid(created.limits);
        return this.checkoutSnapshot();
      }

      this.checkout = {
        ...this.checkout,
        orderId: created.orderId,
        amount: created.amount,
        paymentUrl: created.paymentUrl ?? null,
        planName: created.planName || planName,
      };

      void this.loadRequisitesAndPoll(created.orderId, flow, false);
      return this.checkoutSnapshot();
    } catch (failure) {
      if (flow !== this.flow) return this.checkoutSnapshot();
      this.checkout = {
        ...this.checkout,
        step: "error",
        errorMessage: failure instanceof Error ? failure.message : "Не удалось создать оплату",
      };
      return this.checkoutSnapshot();
    }
  }

  async startTokenCheckout(
    amountRub: number,
    planName: string,
    method: BillingPaymentMethod,
  ): Promise<PluginBillingCheckoutView> {
    const flow = ++this.flow;
    this.stopPolling();
    this.checkout = {
      active: true,
      step: "loading",
      planId: "tokens",
      planName: planName || "Пополнение токенов",
      method,
      amount: amountRub,
      orderId: "",
      paymentUrl: null,
      qrCodeDataUrl: null,
      qrText: null,
      errorMessage: "",
      expiresAt: null,
    };

    try {
      const created = await this.client.createTokenCheckout(amountRub, method);
      if (flow !== this.flow) return this.checkoutSnapshot();

      if (created.status === "success") {
        this.checkout = {
          ...this.checkout,
          step: "paid",
          orderId: created.orderId,
          amount: created.amount,
          expiresAt: null,
        };
        await this.onPaid(created.limits);
        return this.checkoutSnapshot();
      }

      this.checkout = {
        ...this.checkout,
        orderId: created.orderId,
        amount: created.amount,
        paymentUrl: created.paymentUrl ?? null,
      };

      void this.loadRequisitesAndPoll(created.orderId, flow, true);
      return this.checkoutSnapshot();
    } catch (failure) {
      if (flow !== this.flow) return this.checkoutSnapshot();
      this.checkout = {
        ...this.checkout,
        step: "error",
        errorMessage: failure instanceof Error ? failure.message : "Не удалось создать оплату",
      };
      return this.checkoutSnapshot();
    }
  }

  private async loadRequisitesAndPoll(orderId: string, flow: number, isTokenOrder: boolean): Promise<void> {
    try {
      const req = isTokenOrder
        ? await this.client.getTokenRequisites(orderId)
        : await this.client.getBillingRequisites(orderId);
      if (flow !== this.flow) return;
      if (req.status === "paid") {
        await this.handlePaidOrder(orderId, flow, isTokenOrder);
        return;
      }
      this.checkout = {
        ...this.checkout,
        step: "pending",
        paymentUrl: req.payment_link ?? req.payment_url ?? this.checkout.paymentUrl,
        qrCodeDataUrl: req.qr_image ?? req.qr_code_data_url ?? null,
        qrText: req.qr ?? null,
      };
    } catch (failure) {
      if (flow !== this.flow) return;
      if (this.checkout.paymentUrl) {
        this.checkout = {
          ...this.checkout,
          step: "pending",
        };
      } else {
        this.checkout = {
          ...this.checkout,
          step: "error",
          errorMessage: failure instanceof Error ? failure.message : "Не удалось получить реквизиты",
        };
        return;
      }
    }

    this.pollTimer = setInterval(() => {
      void this.pollOrderStatus(orderId, flow, isTokenOrder);
    }, 3000);
    this.pollTimer.unref?.();
  }

  private async pollOrderStatus(orderId: string, flow: number, isTokenOrder: boolean): Promise<void> {
    if (flow !== this.flow) {
      this.stopPolling();
      return;
    }
    try {
      const result = isTokenOrder
        ? await this.client.checkTokenStatus(orderId)
        : await this.client.checkBillingStatus(orderId);
      if (flow !== this.flow) return;
      if (result.status === "success") {
        const exp = "expiresAt" in result ? (result.expiresAt ?? null) : null;
        await this.handlePaidOrder(orderId, flow, isTokenOrder, exp, result.limits);
      } else if (result.status === "failed" || result.status === "expired" || result.status === "cancelled") {
        this.stopPolling();
        this.checkout = {
          ...this.checkout,
          step: "failed",
          errorMessage: "Оплата не прошла или истекло время ожидания.",
        };
      }
    } catch {}
  }

  private async handlePaidOrder(
    orderId: string,
    flow: number,
    isTokenOrder: boolean,
    expiresAt: string | null = null,
    limits?: PluginLimitsSnapshot | null,
  ): Promise<void> {
    this.stopPolling();
    let finalExpiresAt = expiresAt;
    let finalLimits = limits;
    if (finalLimits === undefined) {
      try {
        const status = isTokenOrder
          ? await this.client.checkTokenStatus(orderId)
          : await this.client.checkBillingStatus(orderId);
        if (flow !== this.flow) return;
        finalExpiresAt = ("expiresAt" in status ? status.expiresAt : null) ?? finalExpiresAt;
        finalLimits = status.limits ?? null;
      } catch {}
    }
    if (flow !== this.flow) return;
    this.checkout = {
      ...this.checkout,
      step: "paid",
      expiresAt: finalExpiresAt,
    };
    await this.onPaid(finalLimits);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }
}
