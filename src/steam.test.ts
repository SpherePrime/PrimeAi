import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Harness } from "astra-plugin-sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let directory: string;
let host: Harness;
let failure: Response | undefined;
let revoked = false;
let switchOnModels = false;
let rejectBearerOnce = false;
const calls: { path: string; body: Record<string, string>; bearer: string | null }[] = [];
const window = { usedRequests: 1, limitRequests: 5, usedTokens: 3, limitTokens: 50, percent: 20, resetAt: null, resetInSeconds: 20, planName: "Google" };
const model = { name: "Example", id: "model", routeCount: 1, tokenMultiplier: 3, planLabel: "Google" };

async function start(accountId = "alice") {
  vi.resetModules();
  const { app } = await import("./index.js");
  host = Harness.create(app);
  host.host.userIdentity = { signedIn: true, authorized: true, accountId, installId: "never-send" };
  await host.start();
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "prime-steam-"));
  vi.stubEnv("ASTRA_PLUGIN_DIR", directory);
  vi.stubEnv("ASTRA_DISTRIBUTION", "steam");
  vi.stubEnv("ASTRA_EDITION", "ru");
  calls.length = 0;
  revoked = false;
  switchOnModels = false;
  rejectBearerOnce = false;
  failure = undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/plugin/", "");
    const body = JSON.parse(String(init.body || "{}"));
    calls.push({ path, body, bearer: new Headers(init.headers).get("authorization") });
    if (rejectBearerOnce && path === "limits") {
      rejectBearerOnce = false;
      return Response.json({}, { status: 401 });
    }
    if (switchOnModels && path === "models") host.host.userIdentity.accountId = "bob";
    if (failure && path !== "models" && (!path.startsWith("astra/") || path === "astra/link")) return failure.clone();
    if (revoked && path === "astra/session" && body.refreshToken) return Response.json({}, { status: 401 });
    if (path === "astra/unlink") return Response.json({ ok: true });
    if (path === "astra/session" || path === "astra/link") {
      const linked = Boolean(body.code || body.refreshToken);
      return Response.json({ linked, token: `${body.accountId}-${linked}`, refreshToken: body.code ? "private" : undefined, expiresAt: Date.now() + 120000 });
    }
    if (path === "limits") return Response.json({ planName: "Google", billingSource: "subscription", tokenBalance: 5, fiveHour: window, weekly: window });
    if (path === "models") return Response.json({ models: [model, { ...model, kind: "image", name: "Picture", id: "image", imageGenerationTokens: 200 }, { ...model, kind: "video", id: "video" }, { ...model, id: "hidden", locked: true }, { ...model, name: "https://example.test" }] });
    throw new Error("Unexpected request");
  });
  await start();
});

afterEach(async () => {
  await host.shutdown();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

async function ui(method = "astra.refresh", params = {}) {
  const result = await host.callFromUi(method, params);
  expect(result.error).toBe("");
  expect(result.resultJson).not.toMatch(/Google|billing|planName|planLabel|tokenBalance|tokenMultiplier|private|alice|hidden|https:/i);
  return JSON.parse(result.resultJson);
}

it("exposes only neutral calls and uses guest bearer sessions", async () => {
  expect(await ui("getDistribution")).toEqual({ distribution: "steam", locale: "ru" });
  expect((await host.uiContributions())).toHaveLength(1);
  const state = await ui();
  expect(state).toMatchObject({ linked: false, hasIdentity: true, limits: { weekly: { limitRequests: 5 } } });
  expect(state.models).toContainEqual({ name: "Example", id: "model" });
  expect(calls.find(c => c.path === "limits")?.bearer).toBe("Bearer alice-false");
  expect((await host.callFromUi("getBilling")).error).toBeTruthy();
  expect(JSON.stringify(await host.imageGetModels())).not.toContain("кред.");
  expect(JSON.stringify(await host.aiGetModels())).not.toContain("×3");
  expect((await ui("selectModel", { modelId: "model" })).selectedModelId).toBe("model");
  expect((await ui("setConciseResponses", { enabled: false })).conciseResponses).toBe(false);
});

it("never substitutes an installation identity or uses an old account", async () => {
  host.host.userIdentity.accountId = "";
  expect(await ui("astra.link", { code: "ABCD-EFGH" })).toMatchObject({ hasIdentity: false, linked: false });
  expect(JSON.stringify(await host.aiComplete())).toContain("Войдите в Astra");
  expect(calls).toHaveLength(0);
});

it("restores only the matching credential and unlinks it", async () => {
  expect((await ui("astra.link", { code: "ABCD-EFGH" })).linked).toBe(true);
  await host.shutdown();
  await start("bob");
  expect((await ui()).linked).toBe(false);
  expect(calls.find(c => c.body.accountId === "bob")?.body).toEqual({ accountId: "bob" });
  host.host.userIdentity.accountId = "alice";
  expect((await ui()).linked).toBe(true);
  expect(calls.some(c => c.path === "astra/session" && c.body.refreshToken === "private")).toBe(true);
  expect((await ui("astra.unlink")).linked).toBe(false);
  expect(calls.find(c => c.path === "astra/unlink")?.body).toEqual({ accountId: "alice", refreshToken: "private" });
}, 20000);

it("clears revoked active sessions on bearer rejection", async () => {
  expect((await ui("astra.link", { code: "ABCD-EFGH" })).linked).toBe(true);
  failure = Response.json({ code: "DEVICE_REVOKED", error: "Google" }, { status: 401 });
  expect((await ui()).linked).toBe(false);
  expect(calls.filter(c => c.body.refreshToken)).toHaveLength(0);
  failure = undefined;
  expect((await ui()).linked).toBe(false);
}, 20000);

it.each([[403, "", "Для вас эта модель недоступна."], [429, "requests", "Лимит запросов исчерпан. Попробуйте позже."], [429, "tokens", "Лимит использования исчерпан. Попробуйте позже."]] as const)("neutralizes %i %s errors", async (status, exceeded, message) => {
  failure = Response.json({ error: "Google https://example.test", exceeded }, { status });
  expect(JSON.stringify(await host.aiComplete())).toContain(message);
  expect(JSON.stringify(await host.imageGenerate("test"))).toContain(message);
  expect(JSON.stringify(await host.callTool("primeai_generate_video", { prompt: "test" }))).toContain(message);
  expect(calls.filter(c => c.path === "generate").map(c => c.body.clientId)).toEqual(["alice", "alice"]);
  expect(calls.find(c => c.path === "chat/completions")?.bearer).toBe("Bearer alice-false");
});

it("preserves legitimate provider IDs but excludes login labels", async () => {
  const { steamModels } = await import("./steam-policy.js");
  const provider = { ...model, id: "google/gemini-pro", name: "Gemini Pro" };
  const filtered = steamModels([provider, { ...model, name: "Sign in with Google" }]);
  expect(filtered.map(m => m.id)).toEqual([provider.id]);
});

it("renews a rejected short session only after revalidating its link", async () => {
  await ui("astra.link", { code: "ABCD-EFGH" });
  rejectBearerOnce = true;
  expect((await ui()).linked).toBe(true);
  expect(calls.filter(c => c.body.refreshToken)).toHaveLength(1);
  expect(calls.filter(c => c.path === "limits")).toHaveLength(3);
  revoked = true;
  rejectBearerOnce = true;
  expect((await ui()).linked).toBe(false);
  expect(calls.filter(c => c.path === "limits")).toHaveLength(4);
}, 20000);

it("does not mix identities during a request", async () => {
  switchOnModels = true;
  expect(await ui()).toMatchObject({ linked: false, models: [], limits: null });
  expect(calls.some(c => c.path === "limits")).toBe(false);
});

it("falls back to guest on refresh rejection and deletes the credential", async () => {
  await ui("astra.link", { code: "ABCD-EFGH" });
  await host.shutdown();
  revoked = true;
  await start();
  expect((await ui()).linked).toBe(false);
  await host.shutdown();
  revoked = false;
  await start();
  expect((await ui()).linked).toBe(false);
  expect(calls.filter(c => c.body.refreshToken)).toHaveLength(1);
}, 15000);

it("maps intl code errors and untrusted SSE details without echoing them", async () => {
  await host.shutdown();
  vi.stubEnv("ASTRA_EDITION", "intl");
  await start();
  failure = Response.json({ error: "Google https://example.test" }, { status: 410 });
  expect(await ui("astra.link", { code: "ABCD-EFGH" })).toMatchObject({ linked: false, locale: "intl", error: "The code is invalid or expired." });
  failure = new Response('event: error\ndata: {"type":"error","code":"MODEL_UNAVAILABLE","detail":"Google https://example.test","retryable":false}\n\n', { headers: { "content-type": "text/event-stream" } });
  const result = JSON.stringify(await host.aiComplete());
  expect(result).not.toContain("Google");
  expect(result).toContain("This model is unavailable to you.");
});
