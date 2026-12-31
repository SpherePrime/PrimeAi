import { describe, expect, it } from "vitest";
import { formatCode } from "./steam-view";
import { remainingPercent, resetTime } from "./steam-limits";
import { linkStatus, russianLocale, steamErrorText } from "./steam-status";

const windowData = { usedTokens: 25, limitTokens: 100, usedRequests: 17, limitRequests: 20, percent: 85, resetAt: null, resetInSeconds: 0 };

describe("Steam access", () => {
  it("formats typed and pasted codes", () => {
    expect(formatCode("ab3d")).toBe("AB3D");
    expect(formatCode(" ab3d - 98 Zx ")).toBe("AB3D-98ZX");
  });

  it("uses server percentages regardless of raw counts", () => {
    expect(remainingPercent(windowData)).toBe(15);
    expect(remainingPercent({ ...windowData, percent: 35, limitRequests: 0 })).toBe(65);
    expect(remainingPercent({ ...windowData, percent: 110 })).toBe(0);
    expect(remainingPercent({ ...windowData, percent: -10 })).toBe(100);
    expect(remainingPercent({ ...windowData, limitRequests: 0, limitTokens: 0 })).toBeNull();
  });

  it("uses host locale independently of WebView settings", () => {
    expect(russianLocale("ru-RU")).toBe(true);
    expect(russianLocale("intl")).toBe(false);
    expect(russianLocale("en")).toBe(false);
    expect(russianLocale(undefined)).toBe(true);
  });

  it("distinguishes a disconnected account from an unavailable session", () => {
    expect(linkStatus({ linked: false })).toBe("disconnected");
    expect(linkStatus({ linked: true })).toBe("connected");
    expect(linkStatus({ linked: false, error: "failure" })).toBe("unknown");
    expect(linkStatus({ linked: false, errorKind: "connection", statusKnown: false })).toBe("unknown");
    expect(linkStatus({ linked: true, errorKind: "connection", statusKnown: true })).toBe("connected");
  });

  it("localizes approved error categories without exposing backend messages", () => {
    expect(steamErrorText("code", true)).toBe("Код недействителен или срок его действия истёк.");
    expect(steamErrorText("unavailable", false)).toBe("This model is unavailable to you.");
    expect(steamErrorText("https://example.org", true)).not.toContain("example");
  });

  it("uses server reset times with a relative fallback only for active windows", () => {
    expect(resetTime(windowData, 1000)).toBeNull();
    expect(resetTime({ ...windowData, resetInSeconds: 4 }, 1000)).toBe(5000);
    expect(resetTime({ ...windowData, resetAt: "2026-01-01T04:05:00Z" }, 1000)).toBe(Date.UTC(2026, 0, 1, 4, 5));
  });
});
