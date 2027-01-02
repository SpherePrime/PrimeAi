export interface Limits {
  used5h: number;
  used7d: number;
  limit5h: number;
  limit7d: number;
  reset5h: number;
  reset7d: number;
}

export interface LiveClient {
  liveStatus(): Promise<Limits>;
  liveSession(signal: AbortSignal): Promise<{ ticket: string; url: string; limits: Limits }>;
}

export interface Frame {
  image: string;
  width: number;
  height: number;
  frameId: number;
}

export interface RequestFrame {
  image: string;
  width: number;
  height: number;
  instruction: string;
  actions: boolean;
  draw: boolean;
  history: string[];
}

export interface Analysis {
  limits: Limits;
  tokens: number;
  decision: {
    kind: "wait" | "respond" | "finish";
    speech?: string;
    memory?: string;
    clear?: boolean;
    shapes?: unknown;
    action?: { type: "click" | "scroll"; x: number; y: number; delta?: number };
  };
}

export const shapeTypes = ["arrow", "circle", "box", "highlight", "line", "pen", "marker", "label", "step", "card"] as const;

export function shapes(input: unknown, frame: Pick<Frame, "width" | "height">) {
  const inside = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x < frame.width && y >= 0 && y < frame.height;
  if (!Array.isArray(input) || !input.length || input.length > 12) throw new Error("invalid_shape");
  return input.map(value => {
    if (!value || !shapeTypes.includes(value.type) || !inside(value.x, value.y)) throw new Error("invalid_shape");
    const { type, x, y, x2, y2, width, height, radius, text, color, points } = value;
    if (((x2 != null || y2 != null) && !inside(x2, y2)) || [width, height, radius].some(n => n != null && (!Number.isFinite(n) || n <= 0 || n > 1920))
      || (color != null && (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)))
      || (text != null && (typeof text !== "string" || text.length > 500))
      || (points != null && (!Array.isArray(points) || points.length > 48 || points.some(p => !Array.isArray(p) || p.length !== 2 || !inside(p[0], p[1]))))) throw new Error("invalid_shape");
    return { type, x, y, x2, y2, width, height, radius, text, color, points };
  });
}

export function parseLimits(input: unknown): Limits {
  const value = input as Limits;
  if (!value || ![value.used5h, value.used7d, value.limit5h, value.limit7d, value.reset5h, value.reset7d].every(n => Number.isFinite(n) && n >= 0)) throw new Error("live_unavailable");
  const { used5h, used7d, limit5h, limit7d, reset5h, reset7d } = value;
  return { used5h, used7d, limit5h, limit7d, reset5h, reset7d };
}

export function liveError(error: unknown) {
  return error instanceof Error && ["live_limit", "live_disabled", "live_busy", "invalid_frame", "native_error", "identity", "invalid_instruction"].includes(error.message)
    ? error.message : "live_unavailable";
}
