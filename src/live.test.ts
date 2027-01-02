import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import type { Analysis } from "./live-protocol.js";
import { Live } from "./live.js";

const limits = { used5h: 0, used7d: 0, limit5h: 500, limit7d: 500, reset5h: 0, reset7d: 0 };
const config = { instruction: "help", actions: true, source: "primary", voice: true, draw: true };
function fixture() {
  vi.useFakeTimers();
  let frameId = 1;
  let key = "a";
  const native = { close: vi.fn(), call: vi.fn(async (op: string, input: Record<string, unknown>) => ({
    frameId, changed: Boolean(input.force), image: "YWJj", width: 100, height: 100,
  })) };
  const wire = { close: vi.fn(), connect: vi.fn(async () => limits), analyze: vi.fn(async (_frame: unknown): Promise<Analysis> => ({ limits, tokens: 10, decision: { kind: "wait" } })) };
  const client = { liveSession: vi.fn(), liveStatus: vi.fn(async () => limits) };
  const speak = vi.fn(async () => undefined);
  const live = new Live(async () => ({ key, client }), speak, () => native, () => wire);
  return { live, native, wire, client, speak, change: () => frameId++, switchAccount: () => key = "b" };
}
afterEach(() => { vi.useRealTimers(); });

it("does not grant capture or clicks via tools, or resume a user pause", async () => {
  const { live, native, client } = fixture();
  for (const command of ["start", "resume", "draw", "confirm"]) await expect(live.tool(command, config)).rejects.toThrow();
  await live.control("status");
  await live.control("status");
  expect(client.liveStatus).toHaveBeenCalledTimes(1);
  expect(native.call).not.toHaveBeenCalled();
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  await live.control("pause");
  expect(native.close).toHaveBeenCalled();
  await expect(live.tool("resume")).rejects.toThrow();
  await live.control("resume");
  await live.tool("pause");
  await live.tool("start");
  expect((await live.control("status")).state).toBe("running");
  await live.control("stop");
  await expect(live.tool("start")).rejects.toThrow();
});

it("polls locally and backs off on WAIT; changed content resets the interval", async () => {
  const { live, native, wire, change } = fixture();
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(5999);
  expect(native.call).toHaveBeenCalledTimes(12);
  expect(wire.analyze).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3001);
  expect(wire.analyze).toHaveBeenCalledTimes(1);
  change();
  native.call.mockResolvedValueOnce({ frameId: 2, changed: true, image: "QUJD", width: 100, height: 100 });
  await vi.advanceTimersByTimeAsync(3000);
  expect(wire.analyze).toHaveBeenLastCalledWith(expect.objectContaining({ image: "QUJD" }));
  expect((await live.control("status")).tokens).toBe(20);
  live.reset();
});

it("only accepts a matching single-use UI click on a current frame", async () => {
  const { live, native, wire, speak } = fixture();
  const action = { type: "click", x: 5, y: 6 } as const;
  wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", action, speech: "Help" } });
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  expect(speak).toHaveBeenCalledWith("Help");
  const { pending } = await live.control("status");
  const confirmation = { id: pending!.id, allow: true };
  await expect(live.tool("confirm", confirmation)).rejects.toThrow();
  await live.control("confirm", { id: "wrong", allow: true });
  expect(native.call.mock.calls.some(([op]) => op === "action")).toBe(false);
  await live.control("confirm", confirmation);
  await live.control("confirm", confirmation);
  expect(native.call.mock.calls.filter(([op]) => op === "action")).toEqual([["action", { frameId: 1, action }]]);
  live.reset();
});

it("drops stale output and terminates on account change", async () => {
  const { live, native, wire, change, switchAccount } = fixture();
  let finish!: (value: Analysis) => void;
  wire.analyze.mockImplementation(() => new Promise(resolve => finish = resolve));
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  change();
  await vi.advanceTimersByTimeAsync(5000);
  expect(wire.analyze).toHaveBeenCalledTimes(1);
  finish({ limits, tokens: 1, decision: { kind: "respond", action: { type: "click", x: 5, y: 6 } } });
  await vi.advanceTimersByTimeAsync(1);
  expect((await live.control("status")).pending).toBeUndefined();
  switchAccount();
  await vi.advanceTimersByTimeAsync(500);
  expect(native.close).toHaveBeenCalled();
  expect(wire.close).toHaveBeenCalled();
  expect((await live.control("status")).instruction).toBe("");
});

it("runs standalone local drawing only when armed and releases the overlay", async () => {
  const { live, native, wire } = fixture();
  await live.control("arm", { enabled: true, source: "primary", draw: true, actions: true });
  await live.tool("draw", { shapes: [{ type: "circle", x: 10, y: 20, radius: 5 }] });
  expect(native.call.mock.calls.map(([op]) => op)).toEqual(["capture", "draw"]);
  expect(wire.connect).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6000);
  expect(native.close).toHaveBeenCalledTimes(1);
  await live.tool("start", config);
  await vi.advanceTimersByTimeAsync(1);
  expect(wire.analyze).toHaveBeenCalledWith(expect.objectContaining({ actions: false, instruction: "help" }));
  await live.control("stop");
  await expect(live.tool("start", config)).rejects.toThrow();
});

it("delays active capture and races physical confirmation against UI", async () => {
  const { live, native, wire } = fixture();
  const action = { type: "click", x: 5, y: 6 } as const;
  wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", action } });
  const capture = native.call.getMockImplementation()!;
  native.call.mockImplementation(async (op, input) => op === "confirm" ? { ...await capture(op, input), allow: true } : capture(op, input));
  await live.control("start", { ...config, source: "active" });
  await vi.advanceTimersByTimeAsync(2999);
  expect(native.call).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(native.call.mock.calls.filter(([op]) => op === "action")).toHaveLength(1);
  expect((await live.control("status")).pending).toBeUndefined();
  live.reset();
});

it("backs off changing screens up to a minute and keeps only latest content", async () => {
  const { live, native, wire } = fixture();
  let frameId = 0;
  native.call.mockImplementation(async () => ({ frameId: ++frameId, changed: true, image: Buffer.from(String(frameId)).toString("base64"), width: 100, height: 100 }));
  await live.control("start", config);
  for (const [index, delay] of [6000, 12000, 24000, 48000, 60000, 60000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(wire.analyze).toHaveBeenCalledTimes(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(wire.analyze).toHaveBeenLastCalledWith(expect.objectContaining({ image: Buffer.from(String(frameId)).toString("base64") }));
  }
  live.reset();
});

it("reconnects with fresh tickets, retries unsent frames but never replays ambiguous sends", async () => {
  const { live, wire } = fixture();
  wire.analyze.mockRejectedValueOnce(new Error("not_sent")).mockRejectedValueOnce(new Error("live_busy")).mockRejectedValueOnce(new Error("disconnected"));
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(17000);
  expect(wire.connect).toHaveBeenCalledTimes(3);
  expect(wire.analyze).toHaveBeenCalledTimes(3);
  expect((await live.control("status")).state).toBe("running");
  live.reset();
});

it("discards approvals on frame change, denial, timeout, and stop", async () => {
  for (const reason of ["change", "denied", "timeout", "stop"]) {
    const { live, native, wire, change } = fixture();
    const action = { type: "click", x: 2, y: 3 } as const;
    wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", action } });
    await live.control("start", config);
    await vi.advanceTimersByTimeAsync(1);
    const { pending } = await live.control("status");
    const id = pending!.id;
    if (reason === "change") change();
    if (reason === "denied") await live.control("confirm", { id, allow: false });
    if (reason === "timeout") await vi.advanceTimersByTimeAsync(15000);
    if (reason === "stop") await live.control("stop");
    await live.control("confirm", { id, allow: true });
    expect(native.call.mock.calls.filter(([op]) => op === "action")).toHaveLength(0);
    live.reset();
  }
});

it("does not grant actions or change source through model updates", async () => {
  const { live, native, wire } = fixture();
  wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", action: { type: "scroll", x: 2, y: 3, delta: -1 } } });
  await live.control("start", { ...config, actions: false });
  await live.tool("update", { instruction: "next", actions: true, source: "active" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(await live.control("status")).toMatchObject({ instruction: "next", actions: false, source: "primary" });
  expect(native.call.mock.calls.filter(([op]) => op === "action")).toHaveLength(0);
  live.reset();
});

it("allows explicit retries of disabled or unavailable limits without starting capture", async () => {
  const { live, native, client } = fixture();
  client.liveStatus.mockRejectedValueOnce(new Error("live_unavailable")).mockResolvedValueOnce({ ...limits, limit5h: 0 });
  expect(await live.control("status")).toMatchObject({ error: "live_unavailable" });
  expect(await live.control("status", { refresh: true })).toMatchObject({ limits: { limit5h: 0 } });
  expect(await live.control("status")).toMatchObject({ limits: { limit5h: 0 } });
  expect(await live.control("status", { refresh: true })).toMatchObject({ limits });
  expect(client.liveStatus).toHaveBeenCalledTimes(3);
  expect(native.call).not.toHaveBeenCalled();
});

it("selects the current locale for helper launches and click prompts", async () => {
  const { native, wire, client, speak } = fixture();
  const open = vi.fn(() => native);
  let locale: "ru" | "intl" = "ru";
  const live = new Live(async () => ({ key: "test", client }), speak, open, () => wire, () => locale, vi.fn());
  wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", action: { type: "click", x: 2, y: 3 } } });
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  expect(open).toHaveBeenLastCalledWith(expect.any(Function), "ru");
  expect(speak).toHaveBeenLastCalledWith(expect.stringContaining("подтверждаю клик"));
  expect((await live.control("status")).pending?.text).toBe("Клик (2, 3)?");
  locale = "intl";
  expect((await live.control("status")).pending?.text).toBe("Click (2, 3)?");
  await live.control("pause");
  await live.control("resume");
  await vi.advanceTimersByTimeAsync(3100);
  expect(open).toHaveBeenLastCalledWith(expect.any(Function), "intl");
  expect(speak).toHaveBeenLastCalledWith(expect.stringContaining("confirm click"));
  live.reset();
});

it.each(["NOT_SPOKEN", "failure"])("keeps voice enabled on %s and after stop", async reason => {
  const { native, client, wire } = fixture();
  const speak = vi.fn(async () => {
    if (reason === "failure") throw new Error("transient");
    return { outcome: reason };
  });
  const live = new Live(async () => ({ key: "test", client }), speak, () => native, () => wire);
  wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", speech: "Help" } });
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  expect(speak).toHaveBeenCalled();
  expect((await live.control("stop")).voice).toBe(true);
  await live.control("start", { instruction: "help" });
  expect((await live.control("status")).voice).toBe(true);
  live.reset();
});

it.each(["active", "delayed"])("disabling voice cancels %s voice approval without cancelling UI confirmation", async timing => {
  const { native, client, wire } = fixture();
  const stream = Object.assign(new EventEmitter(), { cancel: vi.fn() });
  const subscribe = vi.fn(() => stream);
  let finish!: () => void;
  const speak = vi.fn(() => new Promise(resolve => { finish = () => resolve({ outcome: "SPOKEN" }); }));
  const live = new Live(async () => ({ key: "test", client }), speak, () => native, () => wire, undefined, subscribe);
  wire.analyze.mockResolvedValue({ limits, tokens: 1, decision: { kind: "respond", action: { type: "click", x: 2, y: 3 } } });
  await live.control("start", config);
  await vi.advanceTimersByTimeAsync(1);
  expect(speak).toHaveBeenCalledOnce();
  if (timing === "active") {
    finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(subscribe).toHaveBeenCalledOnce();
  }
  expect((await live.control("voice", { enabled: false })).voice).toBe(false);
  if (timing === "delayed") {
    await live.control("voice", { enabled: true });
    finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(subscribe).not.toHaveBeenCalled();
  } else expect(stream.cancel).toHaveBeenCalledOnce();
  stream.emit("data", { eventType: "speech_recognized", payloadJson: JSON.stringify({ text: "Confirm click", isFinal: true }) });
  await vi.advanceTimersByTimeAsync(1);
  expect((await live.control("status")).pending).toBeDefined();
  expect(native.call.mock.calls.filter(([op]) => op === "action")).toHaveLength(0);
  live.reset();
});
