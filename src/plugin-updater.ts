import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type UpdateFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface PluginUpdateStatus {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  message: string;
}

export interface PluginUpdateCheckerOptions {
  currentVersion?: string;
  fallbackDirectory?: string;
  checkIntervalMs?: number;
  timeoutMs?: number;
  fetchRequest?: UpdateFetcher;
  now?: () => number;
}

const semverPattern = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function formatUpdateRequiredMessage(currentVersion: string, latestVersion: string): string {
  return [
    `Доступна новая версия плагина PrimeAI: v${latestVersion} (установлена v${currentVersion}). Обновите плагин, прежде чем продолжить.`,
    "",
    "Обновление плагина в Astra может появляться с задержкой — это на стороне самой Astra, повлиять на это мы не можем. Подождите или установите обновление прямо сейчас:",
    `1. Скачайте релиз v${latestVersion} из репозитория:`,
    `https://github.com/SpherePrime/PrimeAi/releases/tag/v${latestVersion}`,
    "2. Чтобы плагин из репозитория работал, в настройках Astra → «Конфиденциальность» включите пункт «Разрешить неподписанные плагины и интеграции игр».",
    "3. Перейдите в «Мастерская» → «Разработка» → «Импорт плагина» → «Выбрать файл», выберите скачанный файл, и плагин установится.",
  ].join("\n");
}

function readVersionFromDirectory(directory: string): string {
  const packagePath = join(directory, "package.json");
  if (existsSync(packagePath)) {
    try {
      const parsed = JSON.parse(readFileSync(packagePath, "utf8")) as { version?: unknown };
      if (typeof parsed.version === "string" && semverPattern.test(parsed.version.trim())) {
        return parsed.version.trim().replace(/^v/, "");
      }
    } catch {
      return "";
    }
  }
  const manifestPath = join(directory, "plugin.toml");
  if (existsSync(manifestPath)) {
    try {
      const content = readFileSync(manifestPath, "utf8");
      const match = /^version\s*=\s*"([^"]+)"/m.exec(content);
      if (match && semverPattern.test(match[1].trim())) {
        return match[1].trim().replace(/^v/, "");
      }
    } catch {
      return "";
    }
  }
  return "";
}

export function readCurrentPluginVersion(pluginDirectory: string, fallbackDirectory?: string): string {
  return readVersionFromDirectory(pluginDirectory) || (fallbackDirectory ? readVersionFromDirectory(fallbackDirectory) : "");
}

function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("Aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export class PluginUpdateChecker {
  private readonly currentVersion: string;
  private readonly checkIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly fetchRequest: UpdateFetcher;
  private readonly now: () => number;
  private lastCheckedAt = -Infinity;
  private inFlight: Promise<PluginUpdateStatus> | undefined;
  private requiredVersion = "";

  constructor(pluginDirectory: string, private readonly serverUrl: string, options: PluginUpdateCheckerOptions = {}) {
    this.currentVersion = (
      options.currentVersion ?? readCurrentPluginVersion(pluginDirectory, options.fallbackDirectory)
    ).trim().replace(/^v/, "");
    this.checkIntervalMs = options.checkIntervalMs ?? 30_000;
    this.timeoutMs = options.timeoutMs ?? 2_500;
    this.fetchRequest = options.fetchRequest ?? fetch;
    this.now = options.now ?? Date.now;
  }

  snapshot(): PluginUpdateStatus {
    const updateAvailable = this.requiredVersion !== "" && this.requiredVersion !== this.currentVersion;
    return {
      currentVersion: this.currentVersion,
      latestVersion: this.requiredVersion,
      updateAvailable,
      message: updateAvailable ? formatUpdateRequiredMessage(this.currentVersion, this.requiredVersion) : "",
    };
  }

  async check(force = false, signal?: AbortSignal): Promise<PluginUpdateStatus> {
    if (!this.currentVersion) return this.snapshot();
    if (!this.inFlight) {
      if (!force && this.now() - this.lastCheckedAt < this.checkIntervalMs) return this.snapshot();
      this.inFlight = this.runCheck().finally(() => {
        this.inFlight = undefined;
      });
    }
    return awaitWithAbort(this.inFlight, signal);
  }

  async getRequiredUpdateMessage(signal?: AbortSignal): Promise<string | null> {
    const status = await this.check(false, signal);
    return status.updateAvailable ? status.message : null;
  }

  private async runCheck(): Promise<PluginUpdateStatus> {
    this.lastCheckedAt = this.now();
    try {
      const response = await this.fetchRequest(`${this.serverUrl}/api/plugin/version`, {
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return this.snapshot();
      const payload = await response.json() as { requiredPluginVersion?: unknown };
      const version = payload.requiredPluginVersion;
      if (typeof version === "string" && (version === "" || semverPattern.test(version))) {
        this.requiredVersion = version.replace(/^v/, "");
      }
    } catch {
      return this.snapshot();
    }
    return this.snapshot();
  }
}
