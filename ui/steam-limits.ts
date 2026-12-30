import type { UiLimitWindow, UiLimitsSnapshot } from "./limits-view";

export type SteamLimits = Pick<UiLimitsSnapshot, "fiveHour" | "weekly" | "monthly">;

export function windowUsage(win: UiLimitWindow) {
  const requests = win.limitRequests > 0 ? Math.max(0, win.limitRequests - win.usedRequests) : null;
  const remaining = win.limitTokens > 0 ? Math.max(0, win.limitTokens - win.usedTokens) : null;
  const available = remaining === 0 && requests !== null ? 0 : requests;
  const percent = available !== null ? available / win.limitRequests * 100 :
    remaining !== null ? remaining / win.limitTokens * 100 : null;
  return { available, percent };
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
    const { available, percent } = windowUsage(win);
    const reset = resetTime(win, Date.now());
    const card = document.createElement("article");
    const value = document.createElement("strong");
    const caption = document.createElement("span");
    const bar = document.createElement("div");
    const time = document.createElement("small");
    if (available !== null) {
      value.textContent = available.toLocaleString(locale);
      caption.textContent = `${ru ? "из" : "of"} ${win.limitRequests.toLocaleString(locale)}`;
    } else if (percent !== null) {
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
    const detail = document.createElement("small");
    if (win.limitTokens > 0) {
      const left = Math.max(0, win.limitTokens - win.usedTokens).toLocaleString(locale);
      detail.textContent = `${ru ? "Остаток токенов" : "Tokens left"}: ${left}`;
    } else if (available !== null) {
      detail.textContent = ru ? "Остаток запросов" : "Requests left";
    }
    card.append(label, value, caption, bar, detail, time);
    container.append(card);
  });
}
