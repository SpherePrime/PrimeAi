import { expect, it } from "vitest";
import { PluginBillingService } from "./billing";
import { RouterClient } from "./router-client";

it.each([[6, 6], [undefined, 1]])("forwards checkout period %s without client prices", async (months, expected) => {
  const requests: unknown[] = [];
  const client = new RouterClient("https://example.test", "test", async (url, init) => {
    requests.push({ url, body: JSON.parse(String(init?.body)) });
    return Response.json({ status: "success", amount: 4050, planName: "Plus", planId: "plus", orderId: "example" });
  });
  const service = new PluginBillingService(client, async () => {});
  const result = await service.startCheckout("plus", "Plus", "balance", months);
  expect(requests).toEqual([{
    url: "https://example.test/api/plugin/billing/checkout",
    body: { planId: "plus", method: "balance", months: expected },
  }]);
  expect(result.amount).toBe(4050);
});
