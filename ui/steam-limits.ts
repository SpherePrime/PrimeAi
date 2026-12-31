import type { UiLimitWindow, UiLimitsSnapshot } from "./limits-view";

export type SteamLimits = Pick<UiLimitsSnapshot, "fiveHour" | "weekly" | "monthly">;

export function remainingPercent(win: UiLimitWindow) {
  if (win.limitTokens <= 0 && win.limitRequests <= 0) return null;
  return Math.max(0, Math.min(100, 100 - win.percent));
}

export function resetTime(win: UiLimitWindow, now: number): number | null {
  const date = Date.parse(win.resetAt ?? "");
  if (Number.isFinite(date)) return date;
  return win.resetInSeconds > 0 ? now + win.resetInSeconds * 1000 : null;
}

export function renderSteamLimits(container: HTMLElement, limits: SteamLimits | null, ru: boolean) {
  container.replaceChildren();
  if (!limits) {
    container.textContent = ru ? "Данные пока недоступны." : "Usage data is unavailable.";
    return;
  }
  const locale = ru ? "ru-RU" : "en-GB";
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const labels = ru ? ["5 часов", "Неделя", "Месяц"] : ["5 hours", "Week", "Month"];
  [limits.fiveHour, limits.weekly, limits.monthly].forEach((win, index) => {
    if (!win) return;
    const percent = remainingPercent(win);
    const reset = resetTime(win, Date.now());
    const card = document.createElement("article");
    const value = document.createElement("strong");
    const caption = document.createElement("span");
    const bar = document.createElement("div");
    const time = document.createElement("small");
    if (percent !== null) {
      value.textContent = percent > 0 && percent < 1 ? "<1%" : `${Math.floor(percent)}%`;
      caption.textContent = ru ? "осталось" : "left";
    } else {
      value.textContent = "∞";
      caption.textContent = ru ? "без ограничений" : "unlimited";
    }
    bar.style.setProperty("--available", `${percent ?? 100}%`);
    time.textContent = reset ? `${ru ? "Сброс" : "Resets"}: ${date.format(reset)}` :
      percent === null ? "" : ru ? "До первого запроса" : "Starts with first request";
    const label = document.createElement("header");
    label.textContent = labels[index];
    card.append(label, value, caption, bar, time);
    container.append(card);
  });
}
