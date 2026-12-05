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
  if (mins < 60) return `Через ${mins} мин`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `Через ${hours} ч ${remMins} мин` : `Через ${hours} ч`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `Через ${days} д ${remHours} ч` : `Через ${days} д`;
}

function toneForRemainingPercent(remainingPercent: number): "ok" | "warn" | "crit" {
  if (remainingPercent <= 10) return "crit";
  if (remainingPercent <= 30) return "warn";
  return "ok";
}

function createClockIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  circle.setAttribute("cx", "12");
  circle.setAttribute("cy", "12");
  circle.setAttribute("r", "9");
  const hand = document.createElementNS("http://www.w3.org/2000/svg", "path");
  hand.setAttribute("d", "M12 7v5l3 2");
  svg.append(circle, hand);
  return svg;
}

function buildWindowCard(label: string, win: UiLimitWindow): { node: HTMLElement; remainingPct: number; hasLimit: boolean } {
  const hasLimit = win.limitTokens > 0 || win.limitRequests > 0;
  const usedPct = Math.max(0, Math.min(100, Math.round(win.percent)));
  const remainingPct = hasLimit ? Math.max(0, 100 - usedPct) : 100;
  const tone = toneForRemainingPercent(remainingPct);

  const card = document.createElement("div");
  card.className = `limits-window is-${tone}`;

  const top = document.createElement("div");
  top.className = "limits-window-top";

  const titleWrap = document.createElement("div");
  titleWrap.className = "limits-window-title-wrap";
  const labelEl = document.createElement("span");
  labelEl.className = "limits-window-title";
  labelEl.textContent = label;
  const subEl = document.createElement("span");
  subEl.className = "limits-window-sub";
  subEl.textContent = hasLimit ? "Остаток лимита" : "Без ограничения";
  titleWrap.append(labelEl, subEl);

  const pctEl = document.createElement("span");
  pctEl.className = `limits-window-percent is-${tone}`;
  pctEl.textContent = hasLimit ? `${remainingPct}%` : "∞";

  top.append(titleWrap, pctEl);

  const meter = document.createElement("div");
  meter.className = "limits-meter";
  const fill = document.createElement("div");
  fill.className = `limits-meter-fill is-${tone}`;
  fill.style.width = `${remainingPct}%`;
  meter.append(fill);

  const meta = document.createElement("div");
  meta.className = "limits-window-meta";

  const usageEl = document.createElement("span");
  const strongUsage = document.createElement("b");
  if (win.limitTokens > 0) {
    const remainingTokens = Math.max(0, win.limitTokens - win.usedTokens);
    strongUsage.textContent = `${formatTokenAmount(remainingTokens)} / ${formatTokenAmount(win.limitTokens)}`;
    usageEl.append("Ост. ", strongUsage, " кред.");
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
  resetEl.className = "limits-window-reset";
  resetEl.append(createClockIcon(), hasLimit ? formatResetIn(win.resetInSeconds) : "Активно");

  meta.append(usageEl, resetEl);
  card.append(top, meter, meta);
  return { node: card, remainingPct, hasLimit };
}

export function renderLimitsCard(
  limits: UiLimitsSnapshot | null,
  elements: {
    planBadge: HTMLElement;
    topPlanChip: HTMLElement;
    windowsContainer: HTMLElement;
    footerNote: HTMLElement;
  },
  onUpgradeClick?: () => void,
): void {
  const { planBadge, topPlanChip, windowsContainer, footerNote } = elements;
  if (!limits) {
    planBadge.textContent = "Free";
    planBadge.classList.remove("is-paid");
    topPlanChip.textContent = "Тарифы";
    windowsContainer.replaceChildren();
    const empty = document.createElement("p");
    empty.className = "limits-empty";
    empty.textContent = "Загрузка лимитов аккаунта…";
    windowsContainer.append(empty);
    footerNote.replaceChildren();
    return;
  }

  const planTitle = limits.planName || "Free";
  const isPaid = planTitle.toLowerCase() !== "free";
  planBadge.textContent = planTitle;
  planBadge.classList.toggle("is-paid", isPaid);
  topPlanChip.textContent = `Тариф: ${planTitle}`;

  const built = [
    buildWindowCard("5 часов", limits.fiveHour),
    buildWindowCard("7 дней", limits.weekly),
  ];
  if (limits.monthly) {
    built.push(buildWindowCard("30 дней", limits.monthly));
  }
  windowsContainer.replaceChildren(...built.map((item) => item.node));

  const cacheText = document.createElement("span");
  cacheText.textContent = limits.cacheWeightPercent > 0
    ? `Учёт кэша: ${limits.cacheWeightPercent}% от стоимости обычных кредитов`
    : "Кэшированный контекст кредиты не списывает (0%)";

  footerNote.replaceChildren(cacheText);

  const lowRemaining = built.some((item) => item.hasLimit && item.remainingPct <= 25);
  if (lowRemaining && onUpgradeClick) {
    const cta = document.createElement("button");
    cta.type = "button";
    cta.className = "limits-foot-cta";
    cta.textContent = "Запас подходит к концу · Увеличить на подписке →";
    cta.addEventListener("click", onUpgradeClick);
    footerNote.append(cta);
  }
}
