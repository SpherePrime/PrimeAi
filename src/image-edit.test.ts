import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Harness } from "astra-plugin-sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GenerationRequest } from "./types.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const photo = { filename: "private.png", mimeType: "image/png", data: png };
const webp = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64");
const inputImages = [photo, { filename: "test.webp", mimeType: "", data: webp }];
const plain = { id: "plain", name: "Draw", routeCount: 1, kind: "image" };
const editor = { ...plain, id: "editor", name: "Edit", acceptsInputImages: true };
const locked = { ...editor, id: "locked", name: "Locked", locked: true };

describe.each(["website", "steam"])("%s image editing", distribution => {
  let host: Harness;
  let directory: string;
  let requests: GenerationRequest[];
  let editEnabled: boolean;
  let failGenerate: boolean;

  beforeEach(async () => {
    vi.resetModules();
    directory = await mkdtemp(join(tmpdir(), "prime-edit-"));
    vi.stubEnv("ASTRA_PLUGIN_DIR", directory);
    vi.stubEnv("ASTRA_DISTRIBUTION", distribution);
    const steam = distribution === "steam";
    await writeFile(join(directory, steam ? "primeai-steam-state.json" : "primeai-state.json"), JSON.stringify({ imageModelId: "plain" }));
    const { PrimeAiRuntime } = await import("./runtime.js");
    const { AccountAuth } = await import("./account-auth.js");
    const { PluginUpdateChecker } = await import("./plugin-updater.js");
    vi.spyOn(PrimeAiRuntime.prototype, "startModelSync").mockImplementation(() => {});
    vi.spyOn(PrimeAiRuntime.prototype, "ensureAstraProviders").mockResolvedValue("");
    vi.spyOn(PluginUpdateChecker.prototype, "getRequiredUpdateMessage").mockResolvedValue(null);
    vi.spyOn(AccountAuth.prototype, "getToken").mockResolvedValue("website");
    vi.spyOn(AccountAuth.prototype, "state").mockResolvedValue({ signedIn: true, email: "", waiting: false, error: "" });
    requests = [];
    editEnabled = true;
    failGenerate = false;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/session")) return Response.json({ token: "token", expiresAt: Date.now() + 120000, linked: false });
      if (url.endsWith("/limits")) return Response.json({});
      if (url.endsWith("/models")) return Response.json({ models: editEnabled ? [plain, locked, editor] : [plain, locked] });
      if (!url.endsWith("/generate")) throw new Error("Unexpected request");
      requests.push(JSON.parse(String(init.body)));
      if (failGenerate) return Response.json({ error: "unavailable" }, { status: 503 });
      return Response.json({ assets: [{ base64: png.toString("base64") }] });
    });
    const { app } = await import("./index.js");
    host = Harness.create(app);
    host.host.userIdentity = { signedIn: true, authorized: true, accountId: "alice", installId: "" };
    await host.start();
  });

  afterEach(async () => {
    await host.shutdown();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  });

  it("advertises the unlocked editor as default even beside a selected draw-only model", async () => {
    const list = await host.imageGetModels();
    expect(list.defaultModel).toBe("Edit");
    expect(list.models.filter(m => m.acceptsInputImages).map(m => m.id)).toEqual(["Edit"]);
  });

  it("forwards original bytes for auto and named edits without requiring a model-list call", async () => {
    for (const model of ["", "Edit"]) {
      const result = await host.imageGenerate("change sky", { model, inputImages, aspectRatio: "16:9" });
      expect(result.data).toEqual(png);
    }
    expect(requests).toEqual(Array(2).fill(expect.objectContaining({ kind: "image", model: "editor", prompt: "change sky", n: 1,
      size: "1792x1024", inputImages: [`data:image/png;base64,${png.toString("base64")}`, `data:image/webp;base64,${webp.toString("base64")}`] })));
    expect(JSON.stringify(requests)).not.toContain("private.png");
    expect((await host.imageGenerate("draw sky")).data).toEqual(png);
    expect(requests[2].model).toBe("plain");
    expect(requests[2]).not.toHaveProperty("inputImages");
  });

  it("refuses unavailable or incompatible editors without sending any image", async () => {
    editEnabled = false;
    for (const model of ["", "Draw", "Locked", "unknown"]) {
      expect((await host.imageGenerate("edit", { model, inputImages })).errorCode).toBe("refused");
    }
    expect(requests).toHaveLength(0);
  });

  it("refuses invalid images, excessive count and combined oversize before generation", async () => {
    const large = { ...photo, data: Buffer.alloc(10 * 1024 * 1024 + 1) };
    png.copy(large.data);
    for (const images of [[photo, { ...photo, data: Buffer.from("GIF89a") }], [photo, { ...photo, data: Buffer.alloc(0) }], Array(17).fill(photo), [large, large]]) {
      expect((await host.imageGenerate("edit", { inputImages: images })).errorCode).toBe("refused");
    }
    expect(requests).toHaveLength(0);
  });

  it("does not invite a second provider to redraw after a failed edit", async () => {
    failGenerate = true;
    expect((await host.imageGenerate("edit", { inputImages })).errorCode).toBe("refused");
    expect(requests).toHaveLength(1);
    expect(requests[0].inputImages).toHaveLength(2);
  });
});
