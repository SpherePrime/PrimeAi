import { createHash, randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { PluginContext } from "astra-plugin-sdk";
import { loadCredential, saveCredential } from "./account-storage.js";
import { responseError, SteamError } from "./steam-policy.js";

interface Session {
  token: string;
  linked: boolean;
  expiresAt: number;
}

export class AstraSession {
  private session?: Session;
  private pending: Promise<void> = Promise.resolve();
  private readonly path: string;
  private readonly binding: string;

  constructor(private readonly ctx: Pick<PluginContext, "getUserIdentity">, readonly accountId: string, private readonly serverUrl: string, directory: string) {
    this.binding = createHash("sha256").update(JSON.stringify([serverUrl, accountId])).digest("hex");
    this.path = join(directory, `primeai-astra-${this.binding}.bin`);
  }

  static async identity(ctx: Pick<PluginContext, "getUserIdentity">): Promise<string> {
    const identity = await ctx.getUserIdentity().catch(() => null);
    if (identity?.signedIn !== true || identity.authorized !== true || typeof identity.accountId !== "string" || !identity.accountId.trim()) {
      throw new SteamError("identity");
    }
    return identity.accountId.trim();
  }

  async check(): Promise<void> {
    if (await AstraSession.identity(this.ctx) !== this.accountId) throw new SteamError("changed");
  }

  get statusKnown(): boolean {
    return !!this.session && this.session.expiresAt > Date.now();
  }

  get linked(): boolean {
    return this.session?.linked === true;
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.pending.then(task);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  private async credential(): Promise<string | undefined> {
    try {
      const stored = await loadCredential(this.path);
      if (stored.binding !== this.binding || typeof stored.refreshToken !== "string" || !stored.refreshToken) throw new SteamError("changed");
      return stored.refreshToken;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  private async clear(): Promise<void> {
    this.session = undefined;
    await rm(this.path, { force: true });
  }

  private async post(action: "session" | "link" | "unlink", params: { code?: string; refreshToken?: string }) {
    await this.check();
    const response = await fetch(`${this.serverUrl}/api/plugin/astra/${action}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: this.accountId, ...params }),
      signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store",
    });
    if (response.status === 401) {
      await this.clear();
      await response.text();
      if (action === "unlink") return { ok: true };
      if (action === "session" && params.refreshToken) return null;
    }
    if (!response.ok) {
      if (response.status === 429) throw new SteamError("retry");
      if (action === "link" && [400, 401, 409, 410, 422].includes(response.status)) throw new SteamError("code");
      throw new SteamError("connection");
    }
    return await response.json() as Record<string, unknown>;
  }

  private parse(value: Record<string, unknown> | null): Session {
    if (!value || typeof value.token !== "string" || !value.token || typeof value.linked !== "boolean"
      || typeof value.expiresAt !== "number" || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= Date.now()) throw new SteamError("connection");
    return { token: value.token, expiresAt: value.expiresAt, linked: value.linked };
  }

  link(code: string): Promise<void> {
    return this.serialize(async () => {
      if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) throw new SteamError("code");
      const result = await this.post("link", { code });
      const session = this.parse(result);
      if (!session.linked || typeof result?.refreshToken !== "string" || !result.refreshToken) throw new SteamError("connection");
      const temporaryPath = `${this.path}.tmp-${randomUUID()}`;
      try {
        await saveCredential(temporaryPath, { refreshToken: result.refreshToken, binding: this.binding });
        await this.check();
        await rename(temporaryPath, this.path);
        this.session = session;
      } finally {
        await rm(temporaryPath, { force: true });
      }
    });
  }

  unlink(): Promise<void> {
    return this.serialize(async () => {
      const refreshToken = await this.credential();
      if (refreshToken && (await this.post("unlink", { refreshToken }))?.ok !== true) throw new SteamError("connection");
      await this.clear();
    });
  }

  private current(rejected?: Session): Promise<Session> {
    return this.serialize(async () => {
      await this.check();
      if (rejected) {
        if (this.session !== rejected) throw new SteamError("changed");
        this.session = undefined;
      }
      if (this.session && this.session.expiresAt > Date.now() + 30000) return this.session;
      const refreshToken = await this.credential();
      const result = await this.post("session", { refreshToken });
      const session = this.parse(result ?? await this.post("session", {}));
      if (session.linked && (!result || !refreshToken)) throw new SteamError("changed");
      if (!session.linked && refreshToken) await this.clear();
      await this.check();
      this.session = session;
      return session;
    });
  }

  async request(url: string, init: RequestInit, rawErrors = false): Promise<Response> {
    return this.send(url, init, await this.current(), true, rawErrors);
  }

  private async send(url: string, init: RequestInit, session: Session, canRenew: boolean, rawErrors: boolean): Promise<Response> {
    init.signal?.throwIfAborted();
    const response = await fetch(url, { ...init, redirect: "error", headers: { ...init.headers, authorization: `Bearer ${session.token}` } });
    if (response.status === 401) {
      const payload = await response.json().catch(() => null) as { code?: string } | null;
      if (canRenew && payload?.code !== "DEVICE_REVOKED") {
        const renewed = await this.current(session);
        if (session.linked !== renewed.linked) throw new SteamError("changed");
        return this.send(url, init, renewed, false, rawErrors);
      }
      await this.serialize(async () => {
        if (this.session === session) await this.clear();
      });
      throw new SteamError("changed");
    }
    await this.check();
    if (this.session !== session) throw new SteamError("changed");
    if (!response.ok && !rawErrors) throw responseError(await response.json().catch(() => null), response.status);
    return response;
  }
}
