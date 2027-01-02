import { s, tool } from "astra-plugin-sdk";
import type { Live } from "./live.js";
import { shapeTypes } from "./live-protocol.js";
import { locale } from "./steam-policy.js";

const coordinate = s.number({ minimum: 0, maximum: 1920 });
const shape = s.object({
  type: s.enum(shapeTypes), x: coordinate, y: coordinate,
  x2: coordinate.optional(), y2: coordinate.optional(), radius: coordinate.optional(),
  width: coordinate.optional(), height: coordinate.optional(), text: s.string().optional(), color: s.string().optional(),
  points: s.array(s.array(coordinate, { minItems: 2, maxItems: 2 }), { maxItems: 48 }).optional(),
});

export function liveTools(get: () => Live) {
  const text = (ru: string, en: string) => locale === "intl" ? en : ru;
  const run = (command: string) => async (params: Record<string, unknown>) => {
    try {
      return { success: true, result: JSON.stringify(await get().tool(command, params)) };
    } catch (error) {
      return { success: false, error: error instanceof Error && /^(?:live_|invalid_|identity$|native_error$|Enable Live |Сначала разрешите Live )/.test(error.message) ? error.message : "live_unavailable" };
    }
  };
  return {
    primeai_live_start: tool({
      description: text("Запусти задачу в уже разрешённом пользователем Live. Сначала пользователь разрешает Live в настройках PrimeAI.", "Start a task in user-enabled Live. The user must first enable Live in PrimeAI settings."),
      input: s.object({ instruction: s.string().optional() }), run: run("start"),
    }),
    primeai_live_update: tool({
      description: text("Обнови задачу текущего Live без изменения разрешений.", "Update the current Live task without changing permissions."),
      input: s.object({ instruction: s.string() }), run: run("update"),
    }),
    primeai_live_stop: tool({ description: text("Останови Live.", "Stop Live."), input: s.object({}), run: run("stop") }),
    primeai_live_pause: tool({ description: text("Приостанови Live.", "Pause Live."), input: s.object({}), run: run("pause") }),
    primeai_live_resume: tool({ description: text("Возобнови Live после паузы ассистента.", "Resume Live after an assistant pause."), input: s.object({}), run: run("resume") }),
    primeai_live_status: tool({ description: text("Проверь состояние Live.", "Check Live status."), input: s.object({}), run: run("status") }),
    primeai_draw: tool({
      description: text("Нарисуй подсказки в разрешённом Live в пикселях от левого верхнего угла кадра. Цвет #RRGGBB.", "Draw hints in enabled Live using frame pixels from top left. Color #RRGGBB."),
      input: s.object({ shapes: s.array(shape, { minItems: 1, maxItems: 12 }), durationMs: s.integer({ minimum: 500, maximum: 30000 }).optional() }), run: run("draw"),
    }),
    primeai_draw_clear: tool({ description: text("Очисти рисунки Live.", "Clear Live drawings."), input: s.object({}), run: run("clear") }),
  };
}

export function liveCalls(get: () => Live) {
  const call = (command: string) => async (params: unknown) => JSON.stringify(await get().control(command,
    params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, unknown> : {}));
  return {
    "live.arm": call("arm"), "live.status": call("status"), "live.start": call("start"), "live.stop": call("stop"),
    "live.pause": call("pause"), "live.resume": call("resume"), "live.update": call("update"), "live.confirm": call("confirm"),
  };
}
