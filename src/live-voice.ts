import type { EventEmitter } from "node:events";

export type SubscribeSpeech = (types: string[]) => EventEmitter & { cancel(): void };

export function voiceApproval(subscribe: SubscribeSpeech, expiresAt: number, reply: (allow: boolean) => void) {
  const stream = subscribe(["speech_recognized"]);
  let closed = false;
  const timer = setTimeout(stop, Math.max(0, expiresAt - Date.now()));
  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    stream.off("data", receive);
    stream.cancel();
  }
  function receive(event: { eventType?: string; payloadJson?: string }) {
    if (closed || event?.eventType !== "speech_recognized" || Date.now() >= expiresAt || !event.payloadJson) return;
    let payload;
    try { payload = JSON.parse(event.payloadJson); }
    catch { stop(); return; }
    if ((payload?.is_final ?? payload?.isFinal) !== true || typeof payload.text !== "string") return;
    const text = payload.text.toLowerCase().trim().replace(/[.!?]+$/, "");
    const allow = text === "подтверждаю клик" || text === "confirm click";
    if (!allow && !["отмена", "нет", "cancel", "no"].includes(text)) return;
    stop();
    reply(allow);
  }
  stream.on("error", stop).once("end", stop).on("data", receive);
  return stop;
}
