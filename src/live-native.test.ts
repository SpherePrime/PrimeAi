import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { Live } from "./live.js";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
const limits = { used5h: 4, used7d: 10, limit5h: 500, limit7d: 1000, reset5h: 0, reset7d: 0 };
const config = { instruction: "help", actions: true, source: "primary", voice: false, draw: true };

function fixture() {
  vi.useFakeTimers();
  vi.spyOn(process, "platform", "get").mockReturnValue("win32");
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  spawn.mockReturnValue(child);
  const requests: string[] = [];
  child.stdin.on("data", line => {
    const { id, op } = JSON.parse(line.toString());
    requests.push(op);
    if (requests.length === 1) child.stdout.write(JSON.stringify({ id, ok: true, changed: true, image: "YWJj", width: 10, height: 10, frameId: 1 }) + "\n");
  });
  const client = { liveStatus: async () => limits, liveSession: vi.fn() };
  const wire = { close: vi.fn(), connect: vi.fn(async () => limits), analyze: vi.fn(async () => ({ limits, tokens: 4, decision: { kind: "respond" as const, action: { type: "click" as const, x: 1, y: 1 } } })) };
  const live = new Live(async () => ({ key: "test", client }), vi.fn(), undefined, () => wire);
  return { live, child, wire, requests };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("stops cleanly on emergency exit with a pending click and capture", async () => {
  const { child, live, wire, requests } = fixture();
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(501);
  expect(requests).toEqual(["capture", "confirm", "capture"]);
  expect((await live.control("status")).pending).toBeDefined();
  child.emit("exit", 0, null);
  await vi.advanceTimersByTimeAsync(21000);
  const status = await live.control("status");
  expect(status).toMatchObject({ state: "idle", actions: false, armed: false, frames: 1, tokens: 4, limits });
  expect(status.pending).toBeUndefined();
  expect(status.error).toBeUndefined();
  expect(wire.close).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(3);
  expect(vi.getTimerCount()).toBe(0);
});

it("waits for exit code after a broken pipe and revokes tool opt-in", async () => {
  const { child, live } = fixture();
  await live.control("arm", { enabled: true });
  await live.tool("start", config);
  await vi.advanceTimersByTimeAsync(501);
  child.stdin.emit("error", Object.assign(new Error("pipe"), { code: "EPIPE" }));
  await vi.advanceTimersByTimeAsync(20);
  child.emit("exit", 0, null);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await live.control("status")).toMatchObject({ state: "idle", armed: false, frames: 1, tokens: 4 });
  await expect(live.tool("start", config)).rejects.toThrow("live_consent");
});

it.each(["spawn", "nonzero", "pipe", "signal"])("keeps %s failures visible", async failure => {
  const { child, live, wire } = fixture();
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  if (failure === "spawn") child.emit("error", new Error("ENOENT"));
  if (failure === "nonzero") child.emit("exit", 1, null);
  if (failure === "pipe") child.stdin.emit("error", Object.assign(new Error("pipe"), { code: "EPIPE" }));
  if (failure === "signal") child.emit("exit", null, "SIGTERM");
  await vi.advanceTimersByTimeAsync(2000);
  expect(await live.control("status")).toMatchObject({ state: "error", error: "native_error" });
  expect(wire.close).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
