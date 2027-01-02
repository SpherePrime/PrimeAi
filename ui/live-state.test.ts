import { describe, expect, it } from "vitest";
import { liveBlock, liveStatus, pendingClick } from "./live-state";

const limits = { used5h: 50, used7d: 100, limit5h: 100, limit7d: 200, reset5h: 300, reset7d: 500 };
const running = {
  state: "running", source: "active", instruction: "Assist", voice: true, draw: false, actions: true,
  frames: 1, tokens: 10, startedAt: 50, pending: { id: "one", text: "Click 12, 45", expiresAt: 120 }, limits,
};

describe("Live controls", () => {
  it("rejects malformed or failed bridge responses rather than inventing an idle session", () => {
    expect(liveStatus(running)).toEqual(running);
    for (const data of [null, { error: "offline" }, { ...running, actions: "true" }, { ...running, armed: 1 }, { ...running, limits: {} }]) {
      expect(() => liveStatus(data)).toThrow();
    }
  });

  it("only offers an unexpired click while running with permission", () => {
    expect(pendingClick(liveStatus(running), 119)).toEqual(running.pending);
    expect(pendingClick(liveStatus(running), 120)).toBeUndefined();
    for (const change of [{ state: "paused" }, { actions: false }, { pending: {} }]) {
      expect(pendingClick(liveStatus({ ...running, ...change }), 100)).toBeUndefined();
    }
  });

  it("distinguishes disabled, exhausted and unknown limits and does not infer a refill", () => {
    expect(liveBlock(undefined, 100)).toBeUndefined();
    expect(liveBlock(limits, 100)).toBeUndefined();
    expect(liveBlock({ ...limits, limit7d: 0 }, 100)).toBe("live_disabled");
    expect(liveBlock({ ...limits, used5h: 100 }, 100)).toBe("live_limit");
    expect(liveBlock({ ...limits, used7d: 201 }, 400)).toBe("live_limit");
    expect(liveBlock({ ...limits, used5h: 100 }, 301)).toBeUndefined();
  });
});
