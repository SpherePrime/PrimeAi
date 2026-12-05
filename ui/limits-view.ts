export interface UiLimitWindow {
  usedTokens: number;
  limitTokens: number;
  usedRequests: number;
  limitRequests: number;
  percent: number;
  resetAt: string | null;
  resetInSeconds: number;
}

export interface UiLimitsSnapshot {
  planName: string;
  cacheWeightPercent: number;
  fiveHour: UiLimitWindow;
  weekly: UiLimitWindow;
  monthly?: UiLimitWindow | null;
}

export function formatTokenAmount(value: number): string {
  const n = Number(value) || 0;
  if (n <= 0) return "0";
  if (n >= 1_000_000_000) {
    const b = n / 1_000_000_000;
    return `${Number.isInteger(b) ? b : b.toFixed(1)}B`;
  }
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 10_000) {
    const k = n / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(0)}K`;
  }
  return n.toLocaleString("ru-RU");
}

function formatResetIn(seconds: number): string {
  if (!seconds || seconds <= 0) return "Окно не начато";
  const mins = Math.ceil(seconds / 60);
  if (mins < 60) return `Сброс через ${mins} мин`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `Сброс через ${hours} ч ${remMins} мин` : `Сброс через ${hours} ч`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `Сброс через ${days} д ${remHours} ч` : `Сброс через ${days} д`;
}

function toneForRemainingPercent(remainingPercent: number): "ok" | "warn" | "crit" {
  if (remainingPercent <= 10) return "crit";
  if (remainingPercent <= 30) return "warn";
  return "ok";
}

function buildWindowCard(label: string, win: UiLimitWindow): HTMLElement {
  const card = document.createElement("div");
  card.className = "limits-window";
  const hasLimit = win.limitTokens > 0 || win.limitRequests > 0;
  const usedPct = Math.max(0, Math.min(100, Math.round(win.percent)));
  const remainingPct = hasLimit ? Math.max(0, 100 - usedPct) : 100;
  card.dataset.tone = toneForRemainingPercent(remainingPct);

  const top = document.createElement("div");
  top.className = "limits-window-top";

  const labelEl = document.createElement("span");
  labelEl.className = "limits-window-label";
  labelEl.textContent = label;

  const pctEl = document.createElement("span");
  pctEl.className = "limits-window-pct";
  pctEl.textContent = hasLimit ? `${remainingPct}%` : "∞";

  top.append(labelEl, pctEl);

  const meter = document.createElement("div");
  meter.className = "limits-meter";
  const fill = document.createElement("div");
  fill.className = "limits-meter-fill";
  fill.style.width = `${remainingPct}%`;
  meter.append(fill);

  const meta = document.createElement("div");
  meta.className = "limits-window-meta";

  const usageEl = document.createElement("span");
  const strongUsage = document.createElement("strong");
  if (win.limitTokens > 0) {
    const remainingTokens = Math.max(0, win.limitTokens - win.usedTokens);
    strongUsage.textContent = `${formatTokenAmount(remainingTokens)} / ${formatTokenAmount(win.limitTokens)}`;
    usageEl.append("Ост. ", strongUsage, " ток.");
  } else if (win.limitRequests > 0) {
    const remainingRequests = Math.max(0, win.limitRequests - win.usedRequests);
    strongUsage.textContent = `${remainingRequests} / ${win.limitRequests}`;
    usageEl.append("Ост. ", strongUsage, " запр.");
  } else {
    strongUsage.textContent = formatTokenAmount(win.usedTokens);
    usageEl.append(strongUsage, " · без лимита");
  }

  if (win.limitTokens > 0 && win.limitRequests > 0) {
    const remainingRequests = Math.max(0, win.limitRequests - win.usedRequests);
    usageEl.append(` · ${remainingRequests}/${win.limitRequests} запр.`);
  }

  const resetEl = document.createElement("span");
  resetEl.textContent = hasLimit ? formatResetIn(win.resetInSeconds) : "Активно";

  meta.append(usageEl, resetEl);
  card.append(top, meter, meta);
  return card;
}

export function renderLimitsCard(
  limits: UiLimitsSnapshot | null,
  elements: {
    planBadge: HTMLElement;
    topPlanChip: HTMLElement;
    windowsContainer: HTMLElement;
    footerNote: HTMLElement;
  },
): void {
  const { planBadge, topPlanChip, windowsContainer, footerNote } = elements;
  if (!limits) {
    planBadge.textContent = "Free";
    topPlanChip.textContent = "Тарифы";
    windowsContainer.replaceChildren();
    const empty = document.createElement("p");
    empty.className = "limits-empty";
    empty.textContent = "Загрузка лимитов аккаунта…";
    windowsContainer.append(empty);
    footerNote.textContent = "";
    return;
  }

  const planTitle = limits.planName || "Free";
  planBadge.textContent = planTitle;
  topPlanChip.textContent = `Тариф: ${planTitle}`;

  const cards = [
    buildWindowCard("5 часов", limits.fiveHour),
    buildWindowCard("7 дней", limits.weekly),
  ];
  if (limits.monthly) {
    cards.push(buildWindowCard("30 дней", limits.monthly));
  }
  windowsContainer.replaceChildren(...cards);

  const cacheText = limits.cacheWeightPercent > 0
    ? `Учёт кэша: ${limits.cacheWeightPercent}% от стоимости обычных токенов`
    : "Кэшированные токены в лимит не списываются (0%)";
  footerNote.textContent = cacheText;
}
