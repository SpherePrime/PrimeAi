import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { Harness } from "astra-plugin-sdk/testing";
import { expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { LiveWire } from "./live-wire.js";
import { RouterClient } from "./router-client.js";
import { PrimeAiRuntime } from "./runtime.js";
import { AccountAuth } from "./account-auth.js";
import { app } from "./index.js";

const limits = { used5h: 1, used7d: 2, limit5h: 500, limit7d: 1000, reset5h: 0, reset7d: 0 };

it("exchanges authenticated single-use tickets for WS decisions on a local socket", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/api/plugin/live" });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("address");
  const headers: unknown[] = [];
  const frames: unknown[] = [];
  server.on("connection", (connection, request) => {
    headers.push(request.headers.authorization);
    connection.on("message", data => {
      const message = JSON.parse(data.toString());
      frames.push(message);
      connection.send(JSON.stringify({ id: message.id, tokens: 10, limits, decision: { kind: "wait" } }));
      connection.close();
    });
  });
  let tickets = 0;
  const client = new RouterClient(`http://127.0.0.1:${address.port}`, "test-session", async (url, init) => {
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-session");
    if (String(url).endsWith("/api/plugin/live/status")) return Response.json({ limits });
    expect(String(url)).toMatch(/\/api\/plugin\/live\/session$/);
    expect(init).toMatchObject({ method: "POST", body: "{}" });
    return Response.json({ ticket: `ticket-${++tickets}`, limits });
  });
  const wire = new LiveWire(client);
  try {
    expect(await client.liveStatus()).toEqual(limits);
    const input = { instruction: "help", image: "YWJj", width: 10, height: 10, actions: false, draw: true, history: [] };
    for (let i = 0; i < 2; i++) {
      expect(await wire.connect()).toEqual(limits);
      expect(await wire.analyze(input)).toMatchObject({ limits, tokens: 10, decision: { kind: "wait" } });
    }
    expect(headers).toEqual(["Bearer ticket-1", "Bearer ticket-2"]);
    expect(frames).toEqual([0, 1].map(() => ({ ...input, id: expect.any(String) })));
  } finally {
    wire.close();
    server.close();
    await once(server, "close");
  }
});

it("exposes opt-in only to the SDK UI, never as a model tool", async () => {
  vi.spyOn(PrimeAiRuntime.prototype, "startModelSync").mockImplementation(() => {});
  vi.spyOn(PrimeAiRuntime.prototype, "ensureAstraProviders").mockResolvedValue("");
  vi.spyOn(AccountAuth.prototype, "getToken").mockResolvedValue("test");
  vi.spyOn(AccountAuth.prototype, "state").mockResolvedValue({ signedIn: true, waiting: false, error: "", email: "" });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/api/plugin/session")) return Response.json({ token: "token", expiresAt: Date.now() + 120000 });
    if (url.endsWith("/api/plugin/live/status")) return Response.json({ limits });
    throw new Error("unexpected");
  });
  const host = await Harness.create(app).start();
  try {
    expect(Object.keys(app.definition.tools!).filter(name => name.startsWith("primeai_live_") || name.startsWith("primeai_draw"))).toHaveLength(8);
    expect((await host.callTool("primeai_live_start", { instruction: "test" })).success).toBe(false);
    expect((await host.callTool("primeai_live_status", {})).success).toBe(true);
    expect(JSON.parse((await host.callFromUi("live.status")).resultJson)).toMatchObject({ limits, armed: false });
    expect(JSON.parse((await host.callFromUi("live.arm", { enabled: true })).resultJson)).toMatchObject({ armed: true });
    expect(JSON.parse((await host.callFromUi("live.stop")).resultJson)).toMatchObject({ state: "idle", armed: false });
    expect((await host.callTool("primeai_live_start", { instruction: "test" })).success).toBe(false);
  } finally {
    await host.shutdown();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("uses Steam bearer auth and drops consent when Astra switches users", async () => {
  vi.resetModules();
  const directory = mkdtempSync(join(tmpdir(), "prime-live-"));
  vi.stubEnv("ASTRA_PLUGIN_DIR", directory);
  vi.stubEnv("ASTRA_DISTRIBUTION", "steam");
  let bearer = "";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/plugin/astra/session")) return Response.json({ linked: false, token: "steam-session", expiresAt: Date.now() + 120000 });
    if (url.endsWith("/api/plugin/live/status")) {
      bearer = new Headers(init.headers).get("authorization") ?? "";
      return Response.json({ limits });
    }
    throw new Error("unexpected");
  });
  const plugin = await import("./index.js");
  const host = Harness.create(plugin.app);
  const identity = { signedIn: true, authorized: true, accountId: "live-synthetic-a", installId: "unused" };
  host.host.userIdentity = identity;
  await host.start();
  try {
    await host.callFromUi("live.status");
    expect(bearer).toBe("Bearer steam-session");
    expect(JSON.parse((await host.callFromUi("live.voice", { enabled: true })).resultJson)).toMatchObject({ voice: true, actions: false, armed: false });
    await host.callFromUi("live.arm", { enabled: true });
    host.host.userIdentity = { ...identity, accountId: "live-synthetic-b" };
    expect((await host.callTool("primeai_live_start", { instruction: "help" })).success).toBe(false);
    expect(JSON.parse((await host.callFromUi("live.status")).resultJson)).toMatchObject({ voice: false, armed: false });
    host.host.userIdentity = identity;
    await host.callFromUi("live.status");
    expect(JSON.parse((await host.callFromUi("live.status")).resultJson)).toMatchObject({ voice: true, armed: false });
  } finally {
    await host.shutdown();
    rmSync(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it("uses Russian Astra over intl edition and tracks language changes without restart", async () => {
  vi.resetModules();
  vi.stubEnv("ASTRA_EDITION", "intl");
  vi.stubEnv("ASTRA_DISTRIBUTION", "website");
  const { PrimeAiRuntime: Runtime } = await import("./runtime.js");
  vi.spyOn(Runtime.prototype, "startModelSync").mockImplementation(() => {});
  vi.spyOn(Runtime.prototype, "ensureAstraProviders").mockResolvedValue("");
  vi.spyOn(Runtime.prototype, "liveAccount").mockResolvedValue({ key: "test", voiceKey: "user", client: new RouterClient("https://example.test", "test", async () => Response.json({ limits })) });
  const { app: plugin } = await import("./index.js");
  const host = await Harness.create(plugin).withLanguage("ru-RU").start();
  const rpc = async (method: string) => JSON.parse((await host.callFromUi(method)).resultJson);
  const description = async () => (await host.listTools()).find(tool => tool.name === "primeai_live_start")?.description;
  try {
    expect(await rpc("getDistribution")).toEqual({ distribution: "website", locale: "ru" });
    expect(await rpc("live.status")).toMatchObject({ locale: "ru", limits });
    expect(await description()).toContain("Запусти");
    expect((await host.callTool("primeai_live_start", { instruction: "help" })).error).toContain("Сначала");
    await host.languageChanged("en-US");
    expect(await rpc("getDistribution")).toMatchObject({ locale: "intl" });
    expect(await rpc("live.stop")).toMatchObject({ locale: "intl" });
    expect(await description()).toContain("Start");
    expect((await host.callTool("primeai_live_start", { instruction: "help" })).error).toContain("Enable");
    await host.languageChanged("ru");
    expect(await description()).toContain("Запусти");
    expect((await import("./steam-policy.js")).hostLocale()).toBe("intl");
  } finally {
    await host.shutdown();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
