import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class LiveVoicePreferences {
  private readonly directory: string;

  constructor(directory: string, private readonly distribution: "website" | "steam") {
    this.directory = join(directory, "primeai-live-voice");
  }

  private path(key: string) {
    const id = createHash("sha256").update(JSON.stringify([this.distribution, key])).digest("hex");
    return join(this.directory, `${id}.json`);
  }

  load(key: string) {
    try {
      return JSON.parse(readFileSync(this.path(key), "utf8"))?.voice === true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  save(key: string, voice: boolean) {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const path = this.path(key);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify({ voice }), { flag: "wx", mode: 0o600 });
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
