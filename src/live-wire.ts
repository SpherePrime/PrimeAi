import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { parseLimits, type Analysis, type Limits, type LiveClient, type RequestFrame } from "./live-protocol.js";

export interface Wire {
  connect(): Promise<Limits>;
  analyze(frame: RequestFrame): Promise<Analysis>;
  close(): void;
}

export class LiveWire implements Wire {
  private socket?: WebSocket;
  private readonly controller = new AbortController();

  constructor(private readonly client: LiveClient) {}

  close() {
    this.controller.abort();
    this.socket?.terminate();
  }

  async connect() {
    const { signal } = this.controller;
    const { ticket, url, limits } = await this.client.liveSession(signal);
    signal.throwIfAborted();
    const socket = this.socket = new WebSocket(url, {
      headers: { authorization: `Bearer ${ticket}` }, handshakeTimeout: 15000, maxPayload: 128 * 1024, perMessageDeflate: false,
    });
    socket.on("error", () => socket.terminate());
    await new Promise<void>((resolve, reject) => {
      const failed = () => reject(new Error("live_unavailable"));
      socket.once("close", failed);
      socket.once("open", () => {
        socket.off("close", failed);
        resolve();
      });
    });
    return limits;
  }

  async analyze(frame: RequestFrame) {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("not_sent");
    const id = randomUUID();
    return new Promise<Analysis>((resolve, reject) => {
      const timer = setTimeout(() => socket.terminate(), 90000);
      function cleanup() {
        clearTimeout(timer);
        socket!.off("message", receive).off("close", disconnected);
      }
      function disconnected() {
        cleanup();
        reject(new Error("disconnected"));
      }
      function receive(data: WebSocket.RawData) {
        try {
          const response = JSON.parse(data.toString());
          if (response.id !== id) return;
          cleanup();
          if (response.error) {
            const error = new Error(response.error);
            if (response.limits) Object.assign(error, { limits: parseLimits(response.limits) });
            throw error;
          }
          if (!Number.isSafeInteger(response.tokens) || response.tokens < 0 || !["wait", "respond", "finish"].includes(response.decision?.kind)) throw new Error("live_unavailable");
          resolve({ limits: parseLimits(response.limits), tokens: response.tokens, decision: response.decision });
        } catch (error) {
          cleanup();
          reject(error);
        }
      }
      socket.on("message", receive).once("close", disconnected);
      socket.send(JSON.stringify({ id, ...frame }));
    });
  }
}
