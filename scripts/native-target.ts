export const helperPath = "dist/primeai-live.exe";
export const noticesPath = "dist/THIRD_PARTY_NOTICES.txt";

export function nativeTarget(platform: NodeJS.Platform, arch: string, env: NodeJS.ProcessEnv) {
  if (env.PRIMEAI_TARGET === "linux-x64" || env.PRIMEAI_TARGET === "macos-arm64") return;
  if (platform === "win32" && arch === "x64") return "windows-x64";
  if (env.PRIMEAI_TARGET === "windows-x64") throw new Error("Live requires a Windows x64 builder");
}

export function checkWindowsHelper(data: Buffer): void {
  const offset = data.length >= 64 ? data.readUInt32LE(60) : 0;
  if (data.toString("ascii", 0, 2) !== "MZ" || offset < 64 || offset + 6 > data.length ||
      data.readUInt32LE(offset) !== 0x4550 || data.readUInt16LE(offset + 4) !== 0x8664) {
    throw new Error("Expected a Windows x64 Live helper");
  }
}
