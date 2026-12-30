import { describe, expect, it } from "vitest";
import { formatCode } from "./steam-view";
import { resetTime, windowUsage } from "./steam-limits";

const windowData = { usedTokens: 25, limitTokens: 100, usedRequests: 17, limitRequests: 20, percent: 85, resetAt: null, resetInSeconds: 0 };

describe("Steam access", () => {
  it("formats typed and pasted codes", () => {
    expect(formatCode("ab3d")).toBe("AB3D");
    expect(formatCode(" ab3d - 98 Zx ")).toBe("AB3D-98ZX");
  });

  it("only displays request counts when known", () => {
    expect(windowUsage(windowData)).toEqual({ available: 3, percent: 15 });
    expect(windowUsage({ ...windowData, limitRequests: 0 })).toEqual({ available: null, percent: 75 });
    expect(windowUsage({ ...windowData, limitRequests: 0, limitTokens: 0 })).toEqual({ available: null, percent: null });
  });

  it("shows no available requests if either resource is exhausted", () => {
    expect(windowUsage({ ...windowData, usedTokens: 100 }).available).toBe(0);
    expect(windowUsage({ ...windowData, usedRequests: 21 }).available).toBe(0);
  });

  it("uses server reset times with a relative fallback only for active windows", () => {
    expect(resetTime(windowData, 1000)).toBeNull();
    expect(resetTime({ ...windowData, resetInSeconds: 4 }, 1000)).toBe(5000);
    expect(resetTime({ ...windowData, resetAt: "2026-01-01T04:05:00Z" }, 1000)).toBe(Date.UTC(2026, 0, 1, 4, 5));
  });
});
