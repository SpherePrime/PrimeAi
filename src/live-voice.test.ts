import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { voiceApproval } from "./live-voice.js";

afterEach(() => vi.useRealTimers());

function prompt() {
  vi.useFakeTimers();
  const stream = Object.assign(new EventEmitter(), { cancel: vi.fn() });
  const subscribe = vi.fn(() => stream);
  const result = vi.fn();
  const stop = voiceApproval(subscribe, Date.now() + 15000, result);
  const say = (text: string, is_final = true) => stream.emit("data", { eventType: "speech_recognized", payloadJson: JSON.stringify({ text, is_final }) });
  return { stream, subscribe, result, say, stop };
}

it("uses a final explicit click confirmation only once and cancels the subscription", () => {
  const { stream, subscribe, result, say } = prompt();
  expect(subscribe).toHaveBeenCalledWith(["speech_recognized"]);
  say("Подтверждаю клик", false);
  say("да");
  say("не подтверждаю клик");
  stream.emit("data", { eventType: "command_triggered", payloadJson: '{"text":"Подтверждаю клик","is_final":true}' });
  expect(result).not.toHaveBeenCalled();
  say("Подтверждаю клик!");
  say("Confirm click");
  expect(result.mock.calls).toEqual([[true]]);
  expect(stream.cancel).toHaveBeenCalledOnce();
});

it("cancels the request on refusal and closes the stream on timeout, cancellation and errors", () => {
  for (const reason of ["refused", "expired", "stopped", "error"]) {
    const { stream, result, say, stop } = prompt();
    if (reason === "refused") say("Отмена.");
    if (reason === "expired") vi.advanceTimersByTime(15001);
    if (reason === "stopped") stop();
    if (reason === "error") stream.emit("error", new Error("denied"));
    say("Confirm click");
    expect(result.mock.calls).toEqual(reason === "refused" ? [[false]] : []);
    expect(stream.cancel).toHaveBeenCalledOnce();
  }
});
