import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type PrimeAppKind = "desktop" | "cli";

export interface AppInstallState {
  active: boolean;
  app: PrimeAppKind | null;
  step: "idle" | "fetching" | "downloading" | "installing" | "launched" | "done" | "error";
  version: string;
  assetName: string;
  progressPercent: number;
  downloadedBytes: number;
  totalBytes: number;
  detail: string;
  errorMessage: string;
  commandText: string;
}

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
  digest?: string | null;
}

export interface GitHubReleaseResponse {
  tag_name?: string;
  assets?: GitHubReleaseAsset[];
}

export interface AppInstallerOptions {
  platform?: NodeJS.Platform;
  fetchFn?: typeof fetch;
  downloadDir?: string;
  launchInstaller?: (filePath: string, platform: NodeJS.Platform) => Promise<void>;
  runCliInstaller?: (
    command: string,
    args: string[],
    onLine: (line: string) => void,
  ) => Promise<{ exitCode: number; output: string; stderrOutput?: string }>;
}

const CLI_RELEASES_API = "https://api.github.com/repos/SpherePrime/CLI/releases/latest";

export function pickDesktopAsset(assets: GitHubReleaseAsset[], platform: NodeJS.Platform): GitHubReleaseAsset | null {
  if (platform === "win32") {
    return (
      assets.find((a) => /^PrimeDesktop-Setup-.*\.exe$/i.test(a.name))
      ?? assets.find((a) => /^Prime\.Desktop_.*_x64-setup\.exe$/i.test(a.name))
      ?? assets.find((a) => /desktop.*\.exe$/i.test(a.name))
      ?? null
    );
  }
  if (platform === "linux") {
    return (
      assets.find((a) => /^PrimeDesktop-Setup-.*\.AppImage$/i.test(a.name))
      ?? assets.find((a) => /Prime\.Desktop_.*\.AppImage$/i.test(a.name))
      ?? assets.find((a) => /Prime\.Desktop-.*\.deb$/i.test(a.name))
      ?? null
    );
  }
  return null;
}

export function resolveUserTempDir(platform: NodeJS.Platform = process.platform): string {
  const envTemp = process.env.TEMP || process.env.TMP;
  if (envTemp && envTemp.trim().length > 0) return envTemp;
  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    return join(localAppData, "Temp");
  }
  return tmpdir();
}

export function cliInstallCommand(
  platform: NodeJS.Platform,
  arch: string = process.arch,
): {
  command: string;
  args: string[];
  displayCommand: string;
} {
  if (platform === "win32") {
    const winArch = arch === "arm64" ? "ARM64" : "AMD64";
    const displayPs = "irm https://raw.githubusercontent.com/SpherePrime/CLI/main/scripts/install.ps1 | iex";
    const localTemp = resolveUserTempDir("win32").replace(/'/g, "''");
    const ps = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$ProgressPreference = 'SilentlyContinue'",
      "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
      `if (-not $env:PROCESSOR_ARCHITECTURE) { $env:PROCESSOR_ARCHITECTURE = '${winArch}' }`,
      `if (-not $env:TEMP -or $env:TEMP -like '*\\Windows\\Temp*') { $env:TEMP = '${localTemp}' }`,
      "if (-not $env:LOCALAPPDATA) { $env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData') }",
      displayPs,
    ].join("; ");
    return {
      command: "powershell.exe",
      args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
      displayCommand: displayPs,
    };
  }
  const sh = "curl -sSfL https://raw.githubusercontent.com/SpherePrime/CLI/main/scripts/install.sh | sh";
  return {
    command: "sh",
    args: ["-c", sh],
    displayCommand: sh,
  };
}

export function extractCliErrorMessage(output: string, exitCode: number): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => (
      line.length > 0
      && !line.startsWith("+ ")
      && !line.startsWith("At line:")
      && !line.startsWith("строка:")
      && !line.startsWith("знак:")
    ));
  const primeLine = lines.find((line) => line.toLowerCase().includes("prime:"));
  if (primeLine) {
    return primeLine.replace(/^.*?prime:\s*/i, "prime: ");
  }
  return lines[0] || `Команда завершилась с кодом ${exitCode}`;
}

async function defaultLaunchInstaller(filePath: string, platform: NodeJS.Platform): Promise<void> {
  if (platform === "linux") {
    await chmod(filePath, 0o755).catch(() => {});
  }
  const child = spawn(filePath, [], {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

async function defaultRunCliInstaller(
  command: string,
  args: string[],
  onLine: (line: string) => void,
): Promise<{ exitCode: number; output: string; stderrOutput: string }> {
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
  const tempDir = resolveUserTempDir();
  const winArch = process.arch === "arm64" ? "ARM64" : "AMD64";
  const sysRoot = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  const basePath = process.env.PATH || process.env.Path || "";
  const winFallbackPath = `${sysRoot}\\System32\\WindowsPowerShell\\v1.0;${sysRoot}\\System32;${sysRoot}`;
  const resolvedCommand = process.platform === "win32" && command === "powershell.exe"
    ? join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : command;
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PROCESSOR_ARCHITECTURE: process.env.PROCESSOR_ARCHITECTURE || winArch,
    TEMP: tempDir,
    TMP: tempDir,
    LOCALAPPDATA: localAppData,
    PATH: process.platform === "win32" ? (basePath ? `${basePath};${winFallbackPath}` : winFallbackPath) : basePath,
  };
  return new Promise((resolve, reject) => {
    const child = spawn(resolvedCommand, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: childEnv,
    });
    const chunks: string[] = [];
    const errChunks: string[] = [];
    const handleData = (target: string[]) => (data: Buffer) => {
      const text = data.toString("utf8");
      chunks.push(text);
      target.push(text);
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const last = lines[lines.length - 1];
      if (last) onLine(last);
    };
    child.stdout?.on("data", handleData([]));
    child.stderr?.on("data", handleData(errChunks));
    child.once("error", reject);
    child.once("close", (code) => {
      resolve({ exitCode: code ?? 1, output: chunks.join(""), stderrOutput: errChunks.join("") });
    });
  });
}

function emptyState(): AppInstallState {
  return {
    active: false,
    app: null,
    step: "idle",
    version: "",
    assetName: "",
    progressPercent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    detail: "",
    errorMessage: "",
    commandText: "",
  };
}

export class AppInstaller {
  private readonly platform: NodeJS.Platform;
  private readonly fetchFn: typeof fetch;
  private readonly downloadDir: string;
  private readonly launchInstaller: (filePath: string, platform: NodeJS.Platform) => Promise<void>;
  private readonly runCliInstaller: NonNullable<AppInstallerOptions["runCliInstaller"]>;
  private current: AppInstallState = emptyState();

  constructor(options: AppInstallerOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.fetchFn = options.fetchFn ?? fetch;
    this.downloadDir = options.downloadDir ?? join(resolveUserTempDir(this.platform), "primeai-setup");
    this.launchInstaller = options.launchInstaller ?? defaultLaunchInstaller;
    this.runCliInstaller = options.runCliInstaller ?? defaultRunCliInstaller;
  }

  state(): AppInstallState {
    return { ...this.current };
  }

  reset(): AppInstallState {
    if (!this.current.active) {
      this.current = emptyState();
    }
    return this.state();
  }

  startInstall(app: PrimeAppKind): AppInstallState {
    if (this.current.active) {
      return this.state();
    }
    const cliCmd = app === "cli" ? cliInstallCommand(this.platform).displayCommand : "";
    this.current = {
      active: true,
      app,
      step: app === "desktop" ? "fetching" : "installing",
      version: "",
      assetName: "",
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      detail: app === "desktop" ? "Ищем последний релиз Prime Desktop на GitHub…" : "Запускаем установку Prime CLI…",
      errorMessage: "",
      commandText: cliCmd,
    };
    void (app === "desktop" ? this.installDesktop() : this.installCli());
    return this.state();
  }

  private async fetchLatestRelease(): Promise<GitHubReleaseResponse> {
    const response = await this.fetchFn(CLI_RELEASES_API, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "PrimeAI-Plugin",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`GitHub вернул ошибку (${response.status})`);
    }
    return response.json() as Promise<GitHubReleaseResponse>;
  }

  private async installDesktop(): Promise<void> {
    try {
      const release = await this.fetchLatestRelease();
      const version = String(release.tag_name ?? "").replace(/^v/i, "");
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const asset = pickDesktopAsset(assets, this.platform);
      if (!asset) {
        throw new Error(`Установщик Prime Desktop для ${this.platform} не найден в последнем релизе`);
      }

      const safeName = basename(asset.name).replace(/[^a-zA-Z0-9._-]/g, "_");
      await mkdir(this.downloadDir, { recursive: true });
      const destPath = join(this.downloadDir, safeName);
      await rm(destPath, { force: true }).catch(() => {});

      this.current = {
        ...this.current,
        step: "downloading",
        version,
        assetName: asset.name,
        totalBytes: Number(asset.size ?? 0),
        downloadedBytes: 0,
        progressPercent: 0,
        detail: `Скачиваем ${asset.name}…`,
      };

      const downloadRes = await this.fetchFn(asset.browser_download_url, {
        headers: { "User-Agent": "PrimeAI-Plugin" },
        redirect: "follow",
        signal: AbortSignal.timeout(180_000),
      });
      if (!downloadRes.ok || !downloadRes.body) {
        throw new Error(`Не удалось скачать установщик (${downloadRes.status})`);
      }

      const headerLength = Number(downloadRes.headers.get("content-length") ?? 0);
      const totalBytes = headerLength > 0 ? headerLength : Number(asset.size ?? 0);
      this.current.totalBytes = totalBytes;

      const hash = createHash("sha256");
      let downloaded = 0;
      const webStream = downloadRes.body;
      const nodeReadable = Readable.fromWeb(webStream as never);
      nodeReadable.on("data", (chunk: Buffer) => {
        downloaded += chunk.length;
        hash.update(chunk);
        const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0;
        this.current = {
          ...this.current,
          downloadedBytes: downloaded,
          totalBytes,
          progressPercent: pct,
        };
      });

      await pipeline(nodeReadable, createWriteStream(destPath));

      if (typeof asset.digest === "string" && asset.digest.startsWith("sha256:")) {
        const expected = asset.digest.slice("sha256:".length).trim().toLowerCase();
        const actual = hash.digest("hex").toLowerCase();
        if (expected && actual !== expected) {
          await rm(destPath, { force: true }).catch(() => {});
          throw new Error("Контрольная сумма установщика не совпала");
        }
      }

      this.current = {
        ...this.current,
        progressPercent: 100,
        detail: `Запускаем установщик ${asset.name}…`,
      };
      await this.launchInstaller(destPath, this.platform);

      this.current = {
        ...this.current,
        active: false,
        step: "launched",
        progressPercent: 100,
        detail: `Установщик ${asset.name} запущен. Завершите установку в открывшемся окне.`,
      };
    } catch (error) {
      this.current = {
        ...this.current,
        active: false,
        step: "error",
        errorMessage: error instanceof Error ? error.message : "Не удалось скачать или запустить Prime Desktop",
      };
    }
  }

  private async installCli(): Promise<void> {
    try {
      try {
        const release = await this.fetchLatestRelease();
        this.current.version = String(release.tag_name ?? "").replace(/^v/i, "");
      } catch {
        // Non-fatal: install script fetches latest release itself
      }

      const { command, args, displayCommand } = cliInstallCommand(this.platform);
      this.current = {
        ...this.current,
        step: "installing",
        commandText: displayCommand,
        detail: "Выполняем официальный скрипт установки Prime CLI…",
      };

      const result = await this.runCliInstaller(command, args, (line) => {
        this.current = {
          ...this.current,
          detail: line,
        };
      });

      if (result.exitCode !== 0) {
        const source = result.stderrOutput?.trim() ? result.stderrOutput : result.output;
        throw new Error(extractCliErrorMessage(source, result.exitCode));
      }

      this.current = {
        ...this.current,
        active: false,
        step: "done",
        progressPercent: 100,
        detail: "Prime CLI успешно установлен! Перезапустите терминал и выполните команду prime.",
      };
    } catch (error) {
      this.current = {
        ...this.current,
        active: false,
        step: "error",
        errorMessage: error instanceof Error ? error.message : "Не удалось установить Prime CLI",
      };
    }
  }
}
