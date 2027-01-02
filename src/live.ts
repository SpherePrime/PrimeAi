import { hostLocale } from "./steam-policy.js";
import { openNative, type Native } from "./live-native.js";
import { liveError, shapes, type Limits, type LiveClient } from "./live-protocol.js";
import type { LiveVoicePreferences } from "./live-preferences.js";
import type { SubscribeSpeech } from "./live-voice.js";
import { LiveRun } from "./live-run.js";
import { LiveWire, type Wire } from "./live-wire.js";

type Params = Record<string, unknown>;
export interface Status {
  armed: boolean;
  state: "idle" | "paused" | "running" | "error";
  instruction: string;
  source: "primary" | "active";
  voice: boolean;
  draw: boolean;
  actions: boolean;
  frames: number;
  tokens: number;
  startedAt: number;
  limits?: Limits;
  error?: string;
  pending?: { id: string; text: string; expiresAt: number };
}
function initial(): Status {
  return { armed: false, state: "idle", instruction: "", source: "primary", voice: false, draw: true, actions: false, frames: 0, tokens: 0, startedAt: 0 };
}

export class Live {
  private status = initial();
  private owner?: string;
  private voiceKey?: string;
  private initialLimits?: Promise<void>;
  private retryLimitsAt = 0;
  private overlay?: Native;
  private overlayTimeout?: NodeJS.Timeout;
  private overlayAt = 0;
  private run?: LiveRun;
  private toolPause = false;
  private revision = 0;
  private nextAnalysis = 0;

  constructor(
    private readonly account: () => Promise<{ key: string; voiceKey?: string; client: LiveClient }>,
    private readonly speak: (text: string) => Promise<unknown>,
    private readonly native = openNative,
    private readonly wire: (client: LiveClient) => Wire = client => new LiveWire(client),
    readonly locale: () => "ru" | "intl" = hostLocale,
    private readonly subscribe?: SubscribeSpeech,
    private readonly preferences?: LiveVoicePreferences,
  ) {}

  private end() {
    this.revision++;
    this.clearOverlay();
    this.run?.close();
    this.run = undefined;
    this.status.pending = undefined;
    this.toolPause = false;
  }

  reset() {
    this.end();
    this.owner = undefined;
    this.voiceKey = undefined;
    this.initialLimits = undefined;
    this.retryLimitsAt = 0;
    this.status = initial();
  }

  private clearOverlay() {
    clearTimeout(this.overlayTimeout);
    this.overlay?.close();
    this.overlay = undefined;
  }

  private async standalone(params: Params) {
    if (!this.status.draw) throw new Error("live_disabled");
    if (Date.now() < this.overlayAt) throw new Error("live_busy");
    this.overlayAt = Date.now() + 1000;
    this.clearOverlay();
    const native: Native = this.overlay = this.native(reason => {
      if (this.overlay !== native) return;
      this.stop();
      this.status.armed = false;
      if (reason === "failed") {
        this.status.state = "error";
        this.status.error = "native_error";
      }
    }, this.locale());
    try {
      const { frameId, width, height } = await native.call("capture", { source: this.status.source, force: true });
      if (this.overlay !== native || !width || !height || frameId === undefined || !await this.identity() || this.overlay !== native) throw new Error("native_error");
      const durationMs = typeof params.durationMs === "number" && Number.isInteger(params.durationMs) ? Math.min(6000, Math.max(500, params.durationMs)) : 5000;
      await native.call("draw", { frameId, shapes: shapes(params.shapes, { width, height }), durationMs });
      if (this.overlay === native) this.overlayTimeout = setTimeout(() => this.clearOverlay(), 6000);
    } catch (error) {
      if (this.overlay === native) this.clearOverlay();
      throw error;
    }
  }

  private stop() {
    this.end();
    this.status = { ...this.status, state: "idle", actions: false, error: undefined };
    this.initialLimits = undefined;
  }

  private async identity() {
    const revision = this.revision;
    const account = await this.account().catch(() => undefined);
    if (revision !== this.revision) return;
    if (!account || (this.owner !== undefined && this.owner !== account.key)) {
      this.reset();
      this.status.error = "identity";
      return;
    }
    if (!this.owner) {
      this.voiceKey = account.voiceKey || account.key;
      try {
        this.status.voice = this.preferences?.load(this.voiceKey) ?? false;
      } catch {
        this.status.error = "voice_save_failed";
      }
    }
    this.owner = account.key;
    return account.client;
  }

  private start(client: LiveClient) {
    this.end();
    this.status.state = "running";
    this.status.error = undefined;
    const run: LiveRun = this.run = new LiveRun(this.status, this.wire(client), this.native, this.speak, this.locale,
      async () => !!await this.identity() && this.run === run,
      () => this.nextAnalysis,
      () => { this.nextAnalysis = Date.now() + 3000; },
      error => {
        if (this.run !== run) return;
        this.stop();
        if (error) {
          this.status.state = "error";
          this.status.armed = false;
          this.status.error = liveError(error);
        }
      }, this.subscribe);
    void run.start();
  }

  async control(command: string, params: Params = {}) {
    const result = await this.apply(command, params);
    return { ...result, locale: this.locale() };
  }

  private async apply(command: string, params: Params): Promise<Status> {
    if (command === "stop") {
      this.stop();
      this.status.armed = false;
      this.status.error = undefined;
      await this.identity();
      return { ...this.status };
    }
    if (command === "pause") {
      this.end();
      if (this.status.state === "running") this.status.state = "paused";
      await this.identity();
      return { ...this.status };
    }
    const client = await this.identity();
    if (!client) return { ...this.status };
    const status = this.status;
    const requestedVoice = command === "voice" ? params.enabled :
      (command === "start" || command === "update" || (command === "arm" && params.enabled === true && status.state === "idle")) ? params.voice : undefined;
    if (typeof requestedVoice === "boolean" && (command === "voice" || requestedVoice !== status.voice)) {
      if (!requestedVoice) this.run?.cancelVoice();
      status.voice = requestedVoice;
      try {
        if (this.voiceKey) this.preferences?.save(this.voiceKey, requestedVoice);
        if (status.error === "voice_save_failed") status.error = undefined;
      } catch {
        return { ...status, error: "voice_save_failed" };
      }
    }
    const limits = status.limits;
    const expired = limits && [limits.reset5h, limits.reset7d].some(reset => reset > 0 && reset <= Date.now());
    const refresh = params.refresh === true && (status.state === "idle" || status.state === "error");
    const retry = status.state === "idle" && (!limits || expired || !limits.limit5h || !limits.limit7d) && Date.now() >= this.retryLimitsAt;
    if (command === "arm" && params.enabled === false && status.armed) {
      this.stop();
      this.status.armed = false;
    } else if (command === "arm" && status.state === "idle") {
      this.end();
      status.armed = params.enabled === true;
      status.actions = false;
      if (status.armed) {
        status.source = params.source === "active" ? "active" : "primary";
        status.draw = params.draw === true;
      }
    } else if (command === "status" && (refresh || retry)) {
      this.initialLimits ??= client.liveStatus().then(limits => {
        if (status !== this.status) return;
        status.limits = limits;
        if (status.state === "idle" || ["live_unavailable", "live_disabled", "live_limit", "live_busy"].includes(status.error ?? "")) {
          status.state = "idle";
          status.error = undefined;
        }
      }, error => { if (status === this.status) status.error = liveError(error); }).finally(() => {
        if (status === this.status) { this.initialLimits = undefined; this.retryLimitsAt = Date.now() + 30000; }
      });
      await this.initialLimits;
    } else if (command === "confirm") {
      await this.run?.confirm(params);
    } else if (command === "resume" && status.state === "paused") {
      this.start(client);
    } else if (command === "start" || command === "update") {
      const instruction = typeof params.instruction === "string" ? params.instruction.trim() : status.instruction;
      if (!instruction || instruction.length > 2000) return { ...status, error: "invalid_instruction" };
      if (command === "start") {
        this.end();
        this.status = { ...initial(), voice: status.voice, limits: status.limits, startedAt: Date.now() };
      }
      const settings = this.status;
      const previousSource = settings.source;
      settings.instruction = instruction;
      if (params.source === "primary" || params.source === "active") settings.source = params.source;
      for (const key of ["actions", "draw"] as const) if (typeof params[key] === "boolean") settings[key] = params[key];
      if (command === "start" || (settings.state === "running" && previousSource !== settings.source)) this.start(client);
      else this.run?.update();
    }
    return { ...this.status };
  }

  async tool(command: string, params: Params = {}) {
    const client = await this.identity();
    if (!client) throw new Error("identity");
    const status = this.status;
    if (command === "status") return { state: status.state, armed: status.armed, frames: status.frames, tokens: status.tokens, error: status.error };
    if (!this.run && !this.toolPause) {
      if (!status.armed || status.state !== "idle") throw new Error("live_consent");
      if (command === "start") {
        const instruction = typeof params.instruction === "string" ? params.instruction.trim() : "";
        if (!instruction || instruction.length > 2000) throw new Error("invalid_instruction");
        this.status = { ...status, instruction, actions: false, startedAt: Date.now(), frames: 0, tokens: 0 };
        this.start(client);
      } else if (command === "draw") await this.standalone(params);
      else if (command === "clear" || command === "stop") this.clearOverlay();
      else throw new Error("live_disabled");
      return { state: this.status.state };
    }
    if (command === "stop") this.stop();
    else if (command === "pause") {
      this.end();
      status.state = "paused";
      this.toolPause = true;
    } else if (command === "resume" || command === "start" || command === "update") {
      if (params.instruction !== undefined && command !== "resume") {
        if (typeof params.instruction !== "string" || !params.instruction.trim() || params.instruction.length > 2000) throw new Error("invalid_instruction");
        status.instruction = params.instruction.trim();
        this.run?.update();
      }
      if (this.toolPause && command !== "update") this.start(client);
    } else if ((command === "draw" || command === "clear") && this.run && status.draw) {
      await this.run.draw(command, params);
    } else throw new Error("live_disabled");
    return { state: this.status.state };
  }
}
