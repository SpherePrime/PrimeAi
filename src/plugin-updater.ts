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
  repository?: string;
  currentVersion?: string;
  fallbackDirectory?: string;
  checkIntervalMs?: number;
  timeoutMs?: number;
  fetchRequest?: UpdateFetcher;
  now?: () => number;
}

const defaultRepository = "SpherePrime/PrimeAi";
const defaultCheckIntervalMs = 5 * 60_000;
const defaultTimeoutMs = 2_500;
const semverPattern = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const releaseTagPattern = /\/releases\/tag\/v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/i;

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(version: string): ParsedSemver | null {
  const match = semverPattern.exec(version.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const max = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < max; index += 1) {
    const partA = a.prerelease[index];
    const partB = b.prerelease[index];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const numericA = /^\d+$/.test(partA);
    const numericB = /^\d+$/.test(partB);
    if (numericA && numericB) {
      const diff = Number(partA) - Number(partB);
      if (diff !== 0) return diff;
      continue;
    }
    if (numericA !== numericB) return numericA ? -1 : 1;
    if (partA !== partB) return partA < partB ? -1 : 1;
  }
  return 0;
}

export function formatUpdateRequiredMessage(currentVersion: string, latestVersion: string): string {
  return [
    `Доступна новая версия плагина PrimeAI: v${latestVersion} (установлена v${currentVersion}). Обновите плагин, прежде чем продолжить.`,
    "",
    "Обновление плагина в Astra может появляться с задержкой — это на стороне самой Astra, повлиять на это мы не можем. Подождите или установите обновление прямо сейчас:",
    "1. Скачайте самый последний релиз из репозитория:",
    "https://github.com/SpherePrime/PrimeAi/releases",
    "2. Чтобы плагин из репозитория работал, в настройках Astra → «Конфиденциальность» включите пункт «Разрешить неподписанные плагины и интеграции игр».",
    "3. Перейдите в «Мастерская» → «Разработка» → «Импорт плагина» → «Выбрать файл», выберите скачанный файл, и плагин установится.",
  ].join("\n");
}

function readVersionFromDirectory(directory: string): string {
  const packagePath = join(directory, "package.json");
  if (existsSync(packagePath)) {
    try {
      const parsed = JSON.parse(readFileSync(packagePath, "utf8")) as { version?: unknown };
      if (typeof parsed.version === "string" && parseSemver(parsed.version)) {
        return parsed.version.trim().replace(/^v/i, "");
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
      if (match && parseSemver(match[1])) {
        return match[1].trim().replace(/^v/i, "");
      }
    } catch {
      return "";
    }
  }
  return "";
}

export function readCurrentPluginVersion(pluginDirectory: string, fallbackDirectory?: string): string {
  return (
    readVersionFromDirectory(pluginDirectory) ||
    (fallbackDirectory ? readVersionFromDirectory(fallbackDirectory) : "") ||
    ""
  );
}

function extractTagVersion(raw: string): string {
  const tagMatch = releaseTagPattern.exec(raw);
  if (tagMatch) return tagMatch[1];
  const parsed = parseSemver(raw);
  return parsed ? raw.trim().replace(/^v/i, "") : "";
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
  private readonly repository: string;
  private readonly currentVersion: string;
  private readonly checkIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly fetchRequest: UpdateFetcher;
  private readonly now: () => number;
  private lastCheckedAt = 0;
  private inFlight: Promise<PluginUpdateStatus> | undefined;
  private cachedStatus: PluginUpdateStatus;

  constructor(pluginDirectory: string, options: PluginUpdateCheckerOptions = {}) {
    this.repository = options.repository ?? defaultRepository;
    this.currentVersion = (
      options.currentVersion ??
      readCurrentPluginVersion(pluginDirectory, options.fallbackDirectory)
    ).trim().replace(/^v/i, "");
    this.checkIntervalMs = options.checkIntervalMs ?? defaultCheckIntervalMs;
    this.timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
    this.fetchRequest = options.fetchRequest ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.cachedStatus = {
      currentVersion: this.currentVersion,
      latestVersion: "",
      updateAvailable: false,
      message: "",
    };
  }

  snapshot(): PluginUpdateStatus {
    return { ...this.cachedStatus };
  }

  async check(force = false, signal?: AbortSignal): Promise<PluginUpdateStatus> {
    if (!this.currentVersion) return this.snapshot();
    if (this.cachedStatus.updateAvailable) return this.snapshot();
    const age = this.now() - this.lastCheckedAt;
    if (!force && this.lastCheckedAt > 0 && age < this.checkIntervalMs) {
      return this.snapshot();
    }
    if (!this.inFlight) {
      this.inFlight = this.runCheck().finally(() => {
        this.inFlight = undefined;
      });
    }
    return awaitWithAbort(this.inFlight, signal);
  }

  async getRequiredUpdateMessage(signal?: AbortSignal): Promise<string | null> {
    if (!this.currentVersion) return null;
    if (this.cachedStatus.updateAvailable) return this.cachedStatus.message;
    const status = await this.check(false, signal);
    return status.updateAvailable ? status.message : null;
  }

  private async runCheck(): Promise<PluginUpdateStatus> {
    this.lastCheckedAt = this.now();
    const latestVersion = await this.fetchLatestVersion();
    if (!latestVersion) return this.snapshot();
    const updateAvailable = compareSemver(latestVersion, this.currentVersion) > 0;
    this.cachedStatus = {
      currentVersion: this.currentVersion,
      latestVersion,
      updateAvailable,
      message: updateAvailable ? formatUpdateRequiredMessage(this.currentVersion, latestVersion) : "",
    };
    return this.snapshot();
  }

  private async fetchLatestVersion(): Promise<string> {
    const fromRedirect = await this.fetchLatestVersionFromRedirect();
    if (fromRedirect) return fromRedirect;
    return this.fetchLatestVersionFromApi();
  }

  private async fetchLatestVersionFromRedirect(): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      const response = await this.fetchRequest(`https://github.com/${this.repository}/releases/latest`, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal,
      });
      const location = response.headers.get("location") ?? "";
      const fromLocation = extractTagVersion(location);
      if (fromLocation) return fromLocation;
      if (response.url) {
        const fromUrl = extractTagVersion(response.url);
        if (fromUrl) return fromUrl;
      }
      return "";
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchLatestVersionFromApi(): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      const response = await this.fetchRequest(`https://api.github.com/repos/${this.repository}/releases/latest`, {
        method: "GET",
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "dwertyfa-prime-ai-plugin",
        },
        signal: controller.signal,
      });
      if (!response.ok) return "";
      const payload = (await response.json()) as {
        tag_name?: unknown;
        draft?: unknown;
        prerelease?: unknown;
      };
      if (payload.draft === true || payload.prerelease === true) return "";
      return typeof payload.tag_name === "string" ? extractTagVersion(payload.tag_name) : "";
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }
}
