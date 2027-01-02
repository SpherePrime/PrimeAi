import { describe, expect, it } from "vitest";
import { checkWindowsHelper, nativeTarget } from "./native-target";

describe("Live helper packaging", () => {
  it("builds for local Windows x64 only by default", () => {
    expect(nativeTarget("win32", "x64", {})).toBe("windows-x64");
    expect(nativeTarget("linux", "x64", {})).toBeUndefined();
    expect(nativeTarget("darwin", "arm64", {})).toBeUndefined();
  });

  it("never includes the Windows helper in another platform's release", () => {
    for (const target of ["linux-x64", "macos-arm64"]) {
      expect(nativeTarget("win32", "x64", { PRIMEAI_TARGET: target })).toBeUndefined();
    }
    expect(nativeTarget("win32", "x64", { PRIMEAI_TARGET: "windows-x64" })).toBe("windows-x64");
    expect(() => nativeTarget("linux", "x64", { PRIMEAI_TARGET: "windows-x64" })).toThrow(/Windows/);
  });

  it("rejects malformed or non-x64 helper artifacts", () => {
    const data = Buffer.alloc(512);
    expect(() => checkWindowsHelper(data)).toThrow();
    data.write("MZ");
    data.writeUInt32LE(128, 60);
    data.write("PE\0\0", 128);
    data.writeUInt16LE(0x14c, 132);
    expect(() => checkWindowsHelper(data)).toThrow();
    data.writeUInt16LE(0x8664, 132);
    expect(() => checkWindowsHelper(data)).not.toThrow();
  });
});
