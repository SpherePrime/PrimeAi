import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountAuth } from "./account-auth.js";
import { saveAccount } from "./account-storage.js";
import { SessionToken } from "./session-token.js";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "prime-login-"));
  await saveAccount(join(directory, "primeai-account.bin"), "account-token", "test@example.org");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await rm(directory, { recursive: true, force: true });
});

it.each([503, 429, 0])("restores after a transient startup failure (%i) and renews two days later", async status => {
  vi.stubGlobal("fetch", async () => {
    if (!status) throw new TypeError("offline");
    return new Response(null, { status });
  });
  const account = new AccountAuth(directory);
  expect(await account.state()).toMatchObject({ signedIn: true, email: "test@example.org" });
  vi.useFakeTimers({ toFake: ["Date"] });
  let requests = 0;
  const session = new SessionToken("https://example.test", async (_, init) => {
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer account-token");
    return Response.json({ token: `session-${++requests}`, expiresAt: Date.now() + 900000 });
  }, () => account.getToken());
  expect(await session.get()).toBe("session-1");
  vi.setSystemTime(Date.now() + 2 * 86400000);
  expect(await session.get()).toBe("session-2");
  await account.logout();
  expect((await new AccountAuth(directory).state()).signedIn).toBe(false);
});

it.each([401, 403])("does not reuse rejected credentials (%i)", async status => {
  vi.stubGlobal("fetch", async () => new Response(null, { status }));
  const account = new AccountAuth(directory);
  expect((await account.state()).signedIn).toBe(false);
  await expect(account.getToken()).rejects.toThrow(/Google/);
});
