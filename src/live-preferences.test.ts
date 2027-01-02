import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { Live } from "./live.js";
import { LiveVoicePreferences } from "./live-preferences.js";

const directories: string[] = [];
function folder() {
  const path = mkdtempSync(join(tmpdir(), "prime-live-"));
  directories.push(path);
  return path;
}
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { force: true, recursive: true });
});
const limits = { used5h: 4, used7d: 10, limit5h: 500, limit7d: 1000, reset5h: 0, reset7d: 0 };
function fixture(directory: string, key: string, distribution: "website" | "steam", voiceKey?: string) {
  const client = { liveStatus: async () => limits, liveSession: vi.fn() };
  return new Live(async () => ({ key, voiceKey, client }), vi.fn(), undefined, undefined, undefined, undefined,
    new LiveVoicePreferences(directory, distribution));
}

it.each(["website", "steam"] as const)("persists only voice across stop and restart on %s", async distribution => {
  const directory = folder();
  const first = fixture(directory, "session-token", distribution, "user-1");
  expect((await first.control("status")).voice).toBe(false);
  expect((await first.control("voice", { enabled: true })).voice).toBe(true);
  await first.control("arm", { enabled: true, draw: true });
  expect((await first.control("stop")).voice).toBe(true);
  first.reset();
  const next = fixture(directory, "renewed-token", distribution, "user-1");
  expect(await next.control("status")).toMatchObject({ voice: true, armed: false, actions: false, state: "idle" });
  expect((await fixture(directory, "other", distribution, "user-2").control("status")).voice).toBe(false);
  expect((await fixture(directory, "other", distribution === "website" ? "steam" : "website", "user-1").control("status")).voice).toBe(false);
  const files = readdirSync(join(directory, "primeai-live-voice"));
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^[a-f0-9]{64}\.json$/);
  expect(JSON.parse(readFileSync(join(directory, "primeai-live-voice", files[0]), "utf8"))).toEqual({ voice: true });
  await next.control("voice", { enabled: false });
  expect((await fixture(directory, "renewed-token", distribution, "user-1").control("status")).voice).toBe(false);
});

it("reports failed saves without persisting actions or starting capture", async () => {
  const directory = folder();
  writeFileSync(join(directory, "primeai-live-voice"), "blocked");
  const live = fixture(directory, "account", "steam");
  expect(await live.control("voice", { enabled: true, actions: true })).toMatchObject({ state: "idle", actions: false, error: "voice_save_failed" });
});
