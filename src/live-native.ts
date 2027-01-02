import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Frame } from "./live-protocol.js";

export interface Native {
  call(op: string, input: Record<string, unknown>): Promise<Partial<Frame> & { changed?: boolean; allow?: boolean }>;
  close(): void;
}

export function openNative(onExit: () => void, locale: "ru" | "intl"): Native {
  if (process.platform !== "win32") throw new Error("native_error");
  const child = spawn(join(__dirname, "primeai-live.exe"), [], {
    windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, PRIMEAI_LIVE_LOCALE: locale },
  });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map<number, (reply?: Record<string, unknown>) => void>();
  let sequence = 0;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    lines.close();
    child.stdin.end();
    child.kill();
    for (const complete of pending.values()) complete();
  }
  function fail() {
    if (closed) return;
    close();
    onExit();
  }
  child.on("exit", fail).on("error", fail);
  child.stdin.on("error", fail);
  child.stdout.on("error", fail);
  lines.on("line", line => {
    try {
      const reply = JSON.parse(line);
      pending.get(reply.id)?.(reply);
    } catch { fail(); }
  });
  return {
    close,
    call(op, input) {
      if (closed) return Promise.reject(new Error("native_error"));
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(fail, op === "confirm" ? 20000 : 8000);
        pending.set(id, reply => {
          clearTimeout(timeout);
          pending.delete(id);
          if (reply?.ok === true) resolve(reply);
          else reject(new Error("native_error"));
        });
        child.stdin.write(JSON.stringify({ ...input, op, id }) + "\n");
      });
    },
  };
}
