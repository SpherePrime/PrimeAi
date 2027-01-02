import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkWindowsHelper, helperPath, nativeTarget, noticesPath } from "./native-target";

function buildNative(): void {
  mkdirSync("dist", { recursive: true });
  copyFileSync("THIRD_PARTY_NOTICES.txt", noticesPath);
  rmSync(helperPath, { force: true });
  if (!nativeTarget(process.platform, process.arch, process.env)) return;

  const { error } = spawnSync("cargo", ["--version"]);
  if (!process.env.PRIMEAI_TARGET && error && "code" in error && error.code === "ENOENT") {
    console.warn("Cargo unavailable. Building without Live; Windows bundles require Rust.");
    return;
  }

  const cwd = "native/live-helper";
  execFileSync("cargo", ["build", "--release", "--locked", "--target-dir", "target"], { cwd, stdio: "inherit" });
  const binary = readFileSync(join(cwd, "target/release/primeai-live.exe"));
  checkWindowsHelper(binary);
  writeFileSync(helperPath, binary);
  console.log(`Built ${helperPath} (${binary.length} bytes)`);
}

buildNative();
