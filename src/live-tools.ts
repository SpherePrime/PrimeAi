import { s, tool } from "astra-plugin-sdk";
import type { Live } from "./live.js";
import { shapeTypes } from "./live-protocol.js";

const coordinate = s.number({ minimum: 0, maximum: 1920 });
const shape = s.object({
  type: s.enum(shapeTypes), x: coordinate, y: coordinate,
  x2: coordinate.optional(), y2: coordinate.optional(), radius: coordinate.optional(),
  width: coordinate.optional(), height: coordinate.optional(), text: s.string().optional(), color: s.string().optional(),
  points: s.array(s.array(coordinate, { minItems: 2, maxItems: 2 }), { maxItems: 48 }).optional(),
});

const errors: Record<string, [string, string]> = {
  live_consent: ["Сначала разрешите Live в настройках PrimeAI.", "Enable Live in PrimeAI settings first."],
  live_disabled: ["Live или запрошенная функция отключены.", "Live or the requested feature is disabled."],
  live_limit: ["Лимит Live исчерпан.", "Live limit reached."],
  live_busy: ["Live занят. Повторите попытку позже.", "Live is busy. Try again later."],
  live_unavailable: ["Live временно недоступен.", "Live is temporarily unavailable."],
  identity: ["Проверьте вход в аккаунт.", "Check your sign-in status."],
  native_error: ["Не удалось выполнить команду Live на компьютере.", "The Live helper could not complete the command."],
  invalid_instruction: ["Задайте инструкцию Live от 1 до 2000 символов.", "Enter a Live instruction of 1 to 2000 characters."],
  invalid_shape: ["Проверьте параметры рисунка.", "Check the drawing parameters."],
  invalid_frame: ["Некорректный кадр Live.", "Invalid Live frame."],
};

export function liveTools(get: () => Live, locale: () => "ru" | "intl") {
  const text = (ru: string, en: string) => locale() === "intl" ? en : ru;
  const run = (command: string) => async (params: Record<string, unknown>) => {
    try {
      return { success: true, result: JSON.stringify(await get().tool(command, params)) };
    } catch (error) {
      const code = error instanceof Error && Object.hasOwn(errors, error.message) ? error.message : "live_unavailable";
      return { success: false, error: text(...errors[code]) };
    }
  };
  return {
    primeai_live_start: tool({
      get description() { return text("Запусти задачу в уже разрешённом пользователем Live. Сначала пользователь разрешает Live в настройках PrimeAI.", "Start a task in user-enabled Live. The user must first enable Live in PrimeAI settings."); },
      input: s.object({ instruction: s.string().optional() }), run: run("start"),
    }),
    primeai_live_update: tool({
      get description() { return text("Обнови задачу текущего Live без изменения разрешений.", "Update the current Live task without changing permissions."); },
      input: s.object({ instruction: s.string() }), run: run("update"),
    }),
    primeai_live_stop: tool({ get description() { return text("Останови Live.", "Stop Live."); }, input: s.object({}), run: run("stop") }),
    primeai_live_pause: tool({ get description() { return text("Приостанови Live.", "Pause Live."); }, input: s.object({}), run: run("pause") }),
    primeai_live_resume: tool({ get description() { return text("Возобнови Live после паузы ассистента.", "Resume Live after an assistant pause."); }, input: s.object({}), run: run("resume") }),
    primeai_live_status: tool({ get description() { return text("Проверь состояние Live.", "Check Live status."); }, input: s.object({}), run: run("status") }),
    primeai_draw: tool({
      get description() { return text("Нарисуй подсказки в разрешённом Live в пикселях от левого верхнего угла кадра. Цвет #RRGGBB.", "Draw hints in enabled Live using frame pixels from top left. Color #RRGGBB."); },
      input: s.object({ shapes: s.array(shape, { minItems: 1, maxItems: 12 }), durationMs: s.integer({ minimum: 500, maximum: 30000 }).optional() }), run: run("draw"),
    }),
    primeai_draw_clear: tool({ get description() { return text("Очисти рисунки Live.", "Clear Live drawings."); }, input: s.object({}), run: run("clear") }),
  };
}

export function liveCalls(get: () => Live) {
  const call = (command: string) => async (params: unknown) => JSON.stringify(await get().control(command,
    params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, unknown> : {}));
  return {
    "live.voice": call("voice"), "live.arm": call("arm"), "live.status": call("status"), "live.start": call("start"), "live.stop": call("stop"),
    "live.pause": call("pause"), "live.resume": call("resume"), "live.update": call("update"), "live.confirm": call("confirm"),
  };
}
