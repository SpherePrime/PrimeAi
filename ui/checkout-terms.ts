import type { PluginBillingPlan, PluginBillingTerm } from "../src/types";
import { formatPlanPrice, formatRub } from "./plan-price";

type TermPlan = Pick<PluginBillingPlan, "priceMonthly" | "originalPriceMonthly" | "discountPercent" | "terms">;

export function checkoutTerms(plan: TermPlan): PluginBillingTerm[] {
  const terms: PluginBillingTerm[] = [{
    months: 1,
    amount: plan.priceMonthly,
    originalAmount: plan.originalPriceMonthly ?? plan.priceMonthly,
    monthlyAmount: plan.priceMonthly,
    discountPercent: 0,
  }];
  if (!Array.isArray(plan.terms)) return terms;
  for (const months of [1, 3, 6, 12]) {
    const quote = plan.terms.find(term => term?.months === months);
    if (!quote || !Number.isFinite(quote.amount) || quote.amount <= 0 ||
        !Number.isFinite(quote.monthlyAmount) || quote.monthlyAmount < 0 ||
        !Number.isFinite(quote.originalAmount) || quote.originalAmount < quote.amount ||
        !Number.isFinite(quote.discountPercent) || quote.discountPercent < 0 || quote.discountPercent > 99) continue;
    if (months === 1) terms[0] = quote;
    else terms.push(quote);
  }
  return terms;
}

export function formatTermPrice(plan: TermPlan, term: PluginBillingTerm, amount = term.amount) {
  const price = formatPlanPrice({
    priceMonthly: term.amount,
    originalPriceMonthly: term.originalAmount,
    discountPercent: term.discountPercent || plan.discountPercent,
  }, amount);
  const matches = term.amount === amount;
  const monthly = term.monthlyAmount === 0 ? "<0.01 ₽" : formatRub(term.monthlyAmount);
  return {
    ...price,
    badge: price.badge && term.discountPercent ? `Доп. ${price.badge}` : price.badge,
    savings: price.original ? formatRub(Math.round((term.originalAmount - amount) * 100) / 100) : undefined,
    monthly: matches && term.months > 1 ? monthly : undefined,
  };
}

export function renderTermOptions(container: HTMLElement, terms: PluginBillingTerm[], selected: PluginBillingTerm,
  onChange: (term: PluginBillingTerm) => void): void {
  container.hidden = terms.length < 2;
  container.replaceChildren(...terms.map(term => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "subscription-months";
    input.value = String(term.months);
    input.checked = selected === term;
    input.addEventListener("change", () => onChange(term));
    const title = document.createElement("span");
    title.textContent = `${term.months} мес.`;
    const discount = document.createElement("small");
    discount.textContent = term.discountPercent ? `−${term.discountPercent}%` : "Базовый";
    label.append(input, title, discount);
    return label;
  }));
}
