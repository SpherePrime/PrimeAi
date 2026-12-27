import type { PluginBillingPlan } from "../src/types";

export function formatRub(amount: number): string {
  const n = Number(amount) || 0;
  return Number.isInteger(n) ? `${n.toLocaleString("ru-RU")} ₽` : `${n.toFixed(2)} ₽`;
}

type PlanPrice = Pick<PluginBillingPlan, "priceMonthly" | "originalPriceMonthly" | "discountPercent">;

interface FormattedPrice {
  current: string;
  original?: string;
  badge?: string;
}

export function formatPlanPrice(plan: PlanPrice, amount = plan.priceMonthly): FormattedPrice {
  const current = formatRub(amount);
  const { originalPriceMonthly, discountPercent } = plan;
  if (amount === plan.priceMonthly && typeof originalPriceMonthly === "number" &&
      Number.isFinite(originalPriceMonthly) && originalPriceMonthly > amount &&
      typeof discountPercent === "number" && discountPercent > 0 && discountPercent <= 99) {
    return { current, original: formatRub(originalPriceMonthly), badge: `−${discountPercent}%` };
  }
  return { current };
}

export function renderPlanPrice(container: HTMLElement, price: FormattedPrice): void {
  const current = document.createElement("b");
  current.textContent = price.current;
  container.replaceChildren(current);
  if (price.original && price.badge) {
    const discount = document.createElement("div");
    discount.className = "pv-plan-discount";
    const original = document.createElement("s");
    original.textContent = price.original;
    const badge = document.createElement("span");
    badge.className = "pv-plan-badge";
    badge.textContent = price.badge;
    discount.append(original, badge);
    container.prepend(discount);
  }
}
