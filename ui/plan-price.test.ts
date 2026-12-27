import { describe, expect, it } from "vitest";
import { formatPlanPrice } from "./plan-price";

const offer = { priceMonthly: 749.25, originalPriceMonthly: 999, discountPercent: 25 };

describe("formatPlanPrice", () => {
  it("uses the server price without applying the discount twice", () => {
    expect(formatPlanPrice(offer)).toEqual({ current: "749.25 ₽", original: "999 ₽", badge: "−25%" });
  });

  it.each([
    { priceMonthly: 749.25 },
    { ...offer, discountPercent: 0 },
    { ...offer, discountPercent: 100 },
    { ...offer, originalPriceMonthly: 749.25 },
    { ...offer, originalPriceMonthly: undefined },
  ])("shows only the current price for %o", (plan) => {
    expect(formatPlanPrice(plan)).toEqual({ current: "749.25 ₽" });
  });

  it("does not attach a stale discount to a different checkout amount", () => {
    expect(formatPlanPrice(offer, 900)).toEqual({ current: "900 ₽" });
  });
});
