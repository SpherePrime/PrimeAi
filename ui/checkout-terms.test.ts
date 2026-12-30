import { expect, it } from "vitest";
import { checkoutTerms, formatTermPrice } from "./checkout-terms";

const plan = { priceMonthly: 750, originalPriceMonthly: 1000, discountPercent: 25 };
const sixMonths = { months: 6, amount: 4050, originalAmount: 6000, monthlyAmount: 675, discountPercent: 10 };

it("uses one month only for older plans and preserves their discount", () => {
  const terms = checkoutTerms(plan);
  expect(terms).toEqual([{ months: 1, amount: 750, originalAmount: 1000, monthlyAmount: 750, discountPercent: 0 }]);
  expect(formatTermPrice(plan, terms[0])).toMatchObject({ current: "750 ₽", badge: "−25%", savings: "250 ₽" });
});

it("defaults to one month and offers only supported server quotes", () => {
  const terms = checkoutTerms({ ...plan, terms: [sixMonths, { ...sixMonths, months: 2 }] });
  expect(terms.map(term => term.months)).toEqual([1, 6]);
});

it("offers a positive total even if the monthly equivalent rounds to zero", () => {
  const tiny = { months: 12, amount: 0.01, originalAmount: 1, monthlyAmount: 0, discountPercent: 99 };
  const terms = checkoutTerms({ ...plan, terms: [tiny, { ...tiny, months: 6, monthlyAmount: -1 }] });
  expect(terms.map(term => term.months)).toEqual([1, 12]);
  expect(formatTermPrice(plan, terms[1])).toMatchObject({ current: "0.01 ₽", monthly: "<0.01 ₽" });
});

it("keeps the additional discount separate and uses server totals, not monthly multiplication", () => {
  const term = { ...sixMonths, amount: 4049.99 };
  expect(formatTermPrice(plan, term)).toEqual({
    current: "4049.99 ₽", original: "6 000 ₽", badge: "Доп. −10%", savings: "1950.01 ₽", monthly: "675 ₽",
  });
  expect(formatTermPrice(plan, term, 4200)).toEqual({ current: "4 200 ₽" });
});
