import { expect, it, vi } from "vitest";
import { Harness } from "astra-plugin-sdk/testing";
import { PrimeAiRuntime } from "./runtime.js";
import { AccountAuth } from "./account-auth.js";
import { PluginUpdateChecker } from "./plugin-updater.js";
import type { GenerationRequest } from "./types.js";
import { app } from "./index.js";

const video = app.definition.tools!.primeai_generate_video;

it("forwards only the current photo through the SDK and the generation client", async () => {
  const requests: GenerationRequest[] = [];
  vi.spyOn(PrimeAiRuntime.prototype, "startModelSync").mockImplementation(() => {});
  vi.spyOn(PrimeAiRuntime.prototype, "ensureAstraProviders").mockResolvedValue("");
  vi.spyOn(PluginUpdateChecker.prototype, "getRequiredUpdateMessage").mockResolvedValue(null);
  vi.spyOn(AccountAuth.prototype, "getToken").mockResolvedValue("test");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/plugin/session")) return Response.json({ token: "token", expiresAt: Date.now() + 120000 });
    if (!url.endsWith("/api/plugin/generate")) throw new Error("Unexpected request");
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ assets: [{ url: "https://example.test/video.mp4" }] });
  });
  const host = await Harness.create(app).start();
  const name = "primeai_generate_video";
  const prompt = "Кот машет лапой";
  const photo = { filename: "cat.png", mimeType: "image/png", data: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") };
  const options = { conversationId: "chat", attachments: [photo] };
  try {
    expect(await host.callTool(name, { prompt, durationSeconds: 10 }, options)).toMatchObject({ success: true });
    expect(requests[0]).toMatchObject({ kind: "video", durationSeconds: 10, inputReference: photo.data.toString("base64") });
    expect((await host.callTool(name, { prompt })).success).toBe(true);
    expect(requests[1]).not.toHaveProperty("inputReference");
    expect((await host.callTool(name, { prompt, useReference: false }, options)).success).toBe(true);
    expect(requests[2]).not.toHaveProperty("inputReference");
    expect((await host.callTool(name, { prompt, useReference: true })).success).toBe(false);
    expect((await host.callTool(name, { prompt }, { attachments: [photo, photo] })).success).toBe(false);
    expect((await host.callTool(name, { prompt }, { attachments: [{ ...photo, data: Buffer.from("GIF89a") }] })).success).toBe(false);
    expect((await host.callTool(name, { prompt }, { attachments: [{ ...photo, data: Buffer.alloc(10485761) }] })).success).toBe(false);
    expect(requests).toHaveLength(3);
  } finally {
    await host.shutdown();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("requests attachments for video calls", () => {
  expect(video.wantsAttachments).toBe(true);
});

it("accepts an omitted duration or a whole number of seconds from 1 to 10", () => {
  const prompt = "Кот гуляет по балкону";
  expect(video.input!.validate({ prompt })).toEqual([]);
  for (const durationSeconds of [1, 10]) {
    expect(video.input!.validate({ prompt, durationSeconds })).toEqual([]);
  }
  for (const durationSeconds of [0, 1.5, 11]) {
    expect(video.input!.validate({ prompt, durationSeconds })).not.toEqual([]);
  }
});
