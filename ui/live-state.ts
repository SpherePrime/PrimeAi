interface LiveLimits {
  used5h: number;
  used7d: number;
  limit5h: number;
  limit7d: number;
  reset5h: number;
  reset7d: number;
}

export interface LiveStatus {
  state: "idle" | "running" | "paused" | "error";
  source: "primary" | "active";
  instruction: string;
  voice: boolean;
  draw: boolean;
  actions: boolean;
  armed?: boolean;
  locale?: "ru" | "intl";
  frames: number;
  tokens: number;
  startedAt: number;
  limits?: LiveLimits;
  pending?: { id: string; text: string; expiresAt: number };
  error?: string;
}

function nonnegative(value: number) {
  return Number.isFinite(value) && value >= 0;
}

export function liveStatus(value: unknown): LiveStatus {
  const data = value as LiveStatus;
  if (!data || !["idle", "running", "paused", "error"].includes(data.state) ||
    !["active", "primary"].includes(data.source) || typeof data.instruction !== "string" ||
    (data.armed !== undefined && typeof data.armed !== "boolean") ||
    ![data.voice, data.draw, data.actions].every(flag => typeof flag === "boolean") ||
    ![data.frames, data.tokens, data.startedAt].every(nonnegative) ||
    data.limits != null && ![data.limits.limit5h, data.limits.limit7d, data.limits.used5h, data.limits.used7d,
      data.limits.reset5h, data.limits.reset7d].every(nonnegative)) throw new Error("invalid_status");
  return data;
}

export function pendingClick(status: LiveStatus, now: number) {
  const click = status.pending;
  if (status.state === "running" && status.actions && click && typeof click.id === "string" && click.id &&
    typeof click.text === "string" && click.text.trim() && Number.isFinite(click.expiresAt) && click.expiresAt > now) return click;
}

export function liveBlock(limits: LiveLimits | undefined, now: number) {
  if (!limits) return;
  if (!limits.limit5h || !limits.limit7d) return "live_disabled";
  if ((limits.used5h >= limits.limit5h && limits.reset5h > now) ||
    (limits.used7d >= limits.limit7d && limits.reset7d > now)) return "live_limit";
}
