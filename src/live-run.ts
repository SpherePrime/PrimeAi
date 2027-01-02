import { limits } from "astra-plugin-sdk";
import { randomUUID } from "node:crypto";
import type { Status } from "./live.js";
import type { Native, NativeExit } from "./live-native.js";
import { shapes, type Limits, type Analysis, type Frame } from "./live-protocol.js";
import { voiceApproval, type SubscribeSpeech } from "./live-voice.js";
import type { Wire } from "./live-wire.js";

type Params = Record<string, unknown>;
type Action = NonNullable<Analysis["decision"]["action"]>;

export class LiveRun {
  private native?: Native;
  private timer?: NodeJS.Timeout;
  private frame?: Frame;
  private lastFrameId?: number;
  private startTimer?: NodeJS.Timeout;
  private closed = false;
  private busy = false;
  private instructionVersion = 0;
  private history: string[] = [];
  private delay = 3000;
  private capturedAt = 0;
  private due = 0;
  private pending?: { action: Action; frameId: number };
  private stopApproval?: () => void;
  private voiceGeneration = 0;
  private speechAt = 0;
  private lastSpeech = "";
  private actionAt = 0;
  private drawAt = 0;
  private reconnects = 0;

  constructor(
    private readonly status: Status,
    private readonly wire: Wire,
    private readonly open: (exit: NativeExit, locale: "ru" | "intl") => Native,
    private readonly speak: (text: string) => Promise<unknown>,
    private readonly locale: () => "ru" | "intl",
    private readonly current: () => Promise<boolean>,
    private readonly earliest: () => number,
    private readonly sent: () => void,
    private readonly finish: (error?: unknown) => void,
    private readonly subscribe?: SubscribeSpeech,
  ) {}

  async start() {
    try {
      const limits = await this.wire.connect();
      if (this.closed || !await this.current()) return;
      this.status.limits = limits;
      if (this.status.source === "active") this.startTimer = setTimeout(() => this.begin(), 3000);
      else this.begin();
    } catch (error) { this.finish(error); }
  }

  private begin() {
    if (this.closed) return;
    try {
      this.native = this.open(reason => {
        this.status.armed = false;
        this.finish(reason === "stopped" ? undefined : new Error("native_error"));
      }, this.locale());
      this.timer = setInterval(() => void this.poll(), 500);
      void this.poll();
    } catch (error) { this.finish(error); }
  }

  close() {
    this.closed = true;
    this.cancelVoice();
    clearInterval(this.timer);
    clearTimeout(this.startTimer);
    this.native?.close();
    this.wire.close();
    this.frame = undefined;
  }

  update() {
    this.instructionVersion++;
    this.history = [];
    this.lastFrameId = undefined;
    this.cancelPending();
    void this.native?.call("clear", {}).catch(error => this.finish(error));
    this.delay = 3000;
    this.due = 0;
  }

  private polling = false;
  private async poll() {
    if (this.polling || this.closed || !this.native) return;
    this.polling = true;
    try {
      if (!await this.current()) return;
      const force = !this.frame || Date.now() - this.capturedAt >= 20000;
      const result = await this.native.call("capture", { source: this.status.source, force });
      if (this.closed) return;
      const { frameId, width, height, image } = result;
      if (force || result.changed || !this.frame || frameId !== this.frame.frameId) {
        if (typeof image !== "string" || !image.length || image.length > 2796204 || Buffer.byteLength(image, "base64") > 2097152
          || !width || !height || ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 1920)
          || typeof frameId !== "number" || !Number.isSafeInteger(frameId)) throw new Error("invalid_frame");
        this.capturedAt = Date.now();
        if (this.frame?.frameId === frameId) this.frame.image = image;
        else {
          this.frame = { image, width, height, frameId };
          if (this.lastFrameId !== undefined && Date.now() - this.due > 3000) this.delay = 3000;
        }
      }
      if (this.pending && (this.pending.frameId !== frameId || Date.now() >= (this.status.pending?.expiresAt ?? 0))) {
        this.cancelPending();
        await this.native.call("clear", {});
        if (this.closed) return;
      }
      if (!this.busy && !this.pending && this.lastFrameId !== frameId && Date.now() >= Math.max(this.earliest(), this.due)) void this.analyze(this.frame);
    } catch (error) { this.finish(error); }
    finally { this.polling = false; }
  }

  private async analyze(frame: Frame) {
    this.busy = true;
    const version = this.instructionVersion;
    const { instruction, actions, draw } = this.status;
    const sentAt = Date.now();
    this.lastFrameId = frame.frameId;
    this.sent();
    try {
      const result = await this.wire.analyze({ instruction, actions, draw, history: this.history, image: frame.image, width: frame.width, height: frame.height });
      if (this.closed || !await this.current()) return;
      this.reconnects = 0;
      this.status.frames++;
      this.status.tokens += result.tokens;
      this.status.limits = result.limits;
      if (version !== this.instructionVersion || (frame !== this.frame && Date.now() - sentAt > 10000)) return;
      const { decision } = result;
      if (typeof decision.memory === "string") this.remember(decision.memory);
      this.delay = decision.kind === "wait" ? Math.min(60000, this.delay * 2) : 3000;
      this.due = sentAt + this.delay;
      if (decision.kind !== "wait") await this.respond(decision, frame, version);
    } catch (error) {
      if (this.closed) return;
      if (error instanceof Error && "limits" in error) this.status.limits = error.limits as Limits;
      if (error instanceof Error && error.message === "live_busy") {
        this.lastFrameId = undefined;
        this.due = Date.now() + 3500;
      } else if (error instanceof Error && ["disconnected", "not_sent"].includes(error.message) && this.reconnects++ < 3) {
        if (error.message === "not_sent") this.lastFrameId = undefined;
        try {
          if (!await this.current()) return;
          const limits = await this.wire.connect();
          if (!this.closed) this.status.limits = limits;
        } catch (failure) { this.finish(failure); }
      } else this.finish(error);
    } finally { this.busy = false; }
  }

  private remember(text: string) {
    this.history = [...this.history.slice(-7), text.slice(0, 500)];
  }

  private async respond(decision: Analysis["decision"], frame: Frame, version: number) {
    const { speech, action } = decision;
    const now = Date.now();
    const generation = this.voiceGeneration;
    const ask = this.status.voice && this.subscribe && this.status.actions && action?.type === "click";
    if (!ask && this.status.voice && typeof speech === "string" && speech.trim() && now - this.speechAt >= (this.lastSpeech === speech ? 30000 : 4000)) {
      this.speechAt = now;
      this.lastSpeech = speech;
      const spoken = speech.slice(0, limits.SPEAK_TEXT_MAX_CHARS);
      void this.play(spoken).then(heard => {
        if (heard && !this.closed && version === this.instructionVersion && generation === this.voiceGeneration) this.remember("Speech: " + spoken);
      });
    }
    if (decision.kind === "finish") return this.finish();
    if (frame !== this.frame) return;
    if (this.status.draw && decision.clear === true) await this.draw("clear", {});
    if (this.status.draw && Array.isArray(decision.shapes) && decision.shapes.length && frame === this.frame && version === this.instructionVersion && now >= this.drawAt) {
      await this.draw("draw", { shapes: decision.shapes });
    }
    if (!this.status.actions || !action || frame !== this.frame || version !== this.instructionVersion || now < this.actionAt) return;
    const { x, y, delta, type } = action;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= frame.width || y >= frame.height) return;
    if (type === "click") {
      this.pending = { frameId: frame.frameId, action: { type, x, y } };
      const locale = this.locale;
      this.status.pending = {
        id: randomUUID(), expiresAt: now + 15000,
        get text() { return `${locale() === "intl" ? "Click" : "Клик"} (${x}, ${y})?`; },
      };
      const { id, expiresAt } = this.status.pending;
      if (ask && this.subscribe && this.status.voice && generation === this.voiceGeneration) {
        const subscribe = this.subscribe;
        const question = locale() === "intl" ? "Click the highlighted point? Say confirm click or cancel." : "Нажать в отмеченной точке? Скажите: подтверждаю клик или отмена.";
        void this.play(question).then(heard => {
          if (!heard || this.closed || !this.status.voice || generation !== this.voiceGeneration || this.status.pending?.id !== id || Date.now() >= expiresAt) return;
          this.stopApproval = voiceApproval(subscribe, expiresAt, allow => void this.confirm({ id, allow }));
        }).catch(() => this.cancelVoice());
      }
      void this.native?.call("confirm", { frameId: frame.frameId, timeoutMs: 15000, x, y }).then(result => {
        if (typeof result.allow === "boolean") return this.confirm({ id, allow: result.allow });
      }).catch(error => this.finish(error));
    } else if (type === "scroll" && delta && Number.isInteger(delta) && Math.abs(delta) <= 3) {
      await this.act(frame.frameId, { type, x, y, delta }, version, now + 3000);
    }
  }

  private async play(text: string) {
    try {
      const result = await this.speak(text);
      return !!result && typeof result === "object" && "outcome" in result && result.outcome === "SPOKEN";
    } catch {
      return false;
    }
  }

  cancelVoice() {
    this.voiceGeneration++;
    this.stopApproval?.();
    this.stopApproval = undefined;
  }

  private cancelPending() {
    this.pending = this.status.pending = undefined;
    this.cancelVoice();
  }

  async confirm(params: Params) {
    const pending = this.pending;
    const request = this.status.pending;
    if (!pending || !request || params.id !== request.id) return;
    this.cancelPending();
    this.actionAt = Date.now() + 5000;
    const version = this.instructionVersion;
    try {
      await this.native?.call("clear", {});
      if (params.allow !== true) { this.remember("Click denied"); return; }
      await this.act(pending.frameId, pending.action, version, request.expiresAt);
    }
    catch (error) { this.finish(error); }
  }

  private async act(frameId: number, action: Action, version: number, expiresAt: number) {
    if (!this.native || this.closed || !await this.current()) return;
    const result = await this.native.call("capture", { source: this.status.source, force: false });
    if (result.changed || result.frameId !== frameId) {
      this.frame = undefined;
      return;
    }
    if (this.closed || !this.status.actions || this.frame?.frameId !== frameId || version !== this.instructionVersion || Date.now() >= expiresAt) return;
    this.actionAt = Date.now() + 5000;
    await this.native.call("action", { frameId, action });
    this.remember("Executed: " + JSON.stringify(action));
  }

  async draw(command: string, params: Params) {
    if (!this.native || this.closed) throw new Error("live_unavailable");
    if (command === "clear") return void await this.native.call("clear", {});
    if (Date.now() < this.drawAt) throw new Error("live_busy");
    const frame = this.frame;
    if (!frame) throw new Error("live_busy");
    const durationMs = typeof params.durationMs === "number" && Number.isInteger(params.durationMs) ? Math.min(30000, Math.max(500, params.durationMs)) : 5000;
    const input = { frameId: frame.frameId, shapes: shapes(params.shapes, frame), durationMs };
    this.drawAt = Date.now() + 1000;
    await this.native.call("draw", input);
  }
}
