import { formatTokenAmount } from "./limits-view";

export interface UiBillingPlan {
  id: string;
  name: string;
  priceMonthly: number;
  recommended: boolean;
  requestsPer5h: number;
  tokensPer5h: number;
  requestsPerWeek: number;
  tokensPerWeek: number;
  monthlyEnabled: boolean;
  requestsPerMonth: number;
  tokensPerMonth: number;
  cacheTokenWeightPercent: number;
}

export interface UiBillingBasePlan {
  id: string;
  name: string;
  requestsPer5h: number;
  tokensPer5h: number;
  requestsPerWeek: number;
  tokensPerWeek: number;
}

export interface UiBillingOverview {
  plans: UiBillingPlan[];
  basePlan?: UiBillingBasePlan | null;
  currentPlan: {
    id: string;
    name: string;
    expiresAt: string | null;
  };
  balance: number;
}

function formatMultiplierWord(value: number): { num: string; word: string } {
  const roundedInt = Math.round(value);
  if (Math.abs(value - roundedInt) < 0.05) {
    const mod10 = roundedInt % 10;
    const mod100 = roundedInt % 100;
    const word = mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14) ? "раза" : "раз";
    return { num: String(roundedInt), word };
  }
  return { num: String(Number(value.toFixed(1))), word: "раза" };
}

function formatRelativeWindowSpec(
  tokens: number,
  requests: number,
  refTokens: number,
  refRequests: number,
  refName: string,
): string {
  if (tokens <= 0 && requests <= 0) return "Без ограничений";
  const ratio = tokens > 0 && refTokens > 0
    ? tokens / refTokens
    : requests > 0 && refRequests > 0
      ? requests / refRequests
      : 0;
  if (ratio > 1.05) {
    const { num, word } = formatMultiplierWord(ratio);
    return `В ${num} ${word} больше ${refName}`;
  }
  return "Повышенный лимит";
}

function formatRub(amount: number): string {
  const n = Number(amount) || 0;
  return Number.isInteger(n) ? `${n.toLocaleString("ru-RU")} ₽` : `${n.toFixed(2)} ₽`;
}

function formatWindowSpec(tokens: number, requests: number): string {
  if (tokens <= 0 && requests <= 0) return "Без ограничений";
  const parts: string[] = [];
  if (tokens > 0) parts.push(`${formatTokenAmount(tokens)} кред.`);
  if (requests > 0) parts.push(`${requests} запр.`);
  return parts.join(" · ");
}

function createCheckSvg(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M2.5 6.2 5 8.7 9.5 3.5");
  svg.append(path);
  return svg;
}

function createAppSvg(kind: "desktop" | "cli"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (kind === "desktop") {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "4");
    rect.setAttribute("width", "18");
    rect.setAttribute("height", "12");
    rect.setAttribute("rx", "2.5");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M8 20h8M12 16v4");
    svg.append(rect, path);
  } else {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "4");
    rect.setAttribute("width", "18");
    rect.setAttribute("height", "16");
    rect.setAttribute("rx", "2.5");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "m8 10 3 2.5L8 15M13 15h4");
    svg.append(rect, path);
  }
  return svg;
}

function createInstallArrowSvg(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M12 4v11m0 0-4-4m4 4 4-4M5 20h14");
  svg.append(path);
  return svg;
}

function createAppTile(
  kind: "desktop" | "cli",
  title: string,
  subtitle: string,
  onInstallApp?: (app: "desktop" | "cli") => void,
): HTMLButtonElement {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "pv-plan-eco-item";
  tile.title = kind === "desktop" ? "Скачать и запустить установщик Prime Desktop" : "Установить Prime CLI командой";

  const icon = document.createElement("span");
  icon.className = "pv-plan-eco-icon";
  icon.append(createAppSvg(kind));

  const copy = document.createElement("span");
  copy.className = "pv-plan-eco-copy";
  const name = document.createElement("span");
  name.className = "pv-plan-eco-name";
  name.textContent = title;
  const sub = document.createElement("span");
  sub.className = "pv-plan-eco-sub";
  sub.textContent = subtitle;
  copy.append(name, sub);

  const action = document.createElement("span");
  action.className = "pv-plan-eco-dl";
  action.append(createInstallArrowSvg());

  tile.append(icon, copy, action);
  tile.addEventListener("click", () => {
    onInstallApp?.(kind);
  });
  return tile;
}

function createEcosystemBlock(onInstallApp?: (app: "desktop" | "cli") => void): HTMLDivElement {
  const box = document.createElement("div");
  box.className = "pv-plan-eco";

  const head = document.createElement("div");
  head.className = "pv-plan-eco-head";
  const title = document.createElement("span");
  title.className = "pv-plan-eco-title";
  title.textContent = "Приложения";
  const pill = document.createElement("span");
  pill.className = "pv-plan-eco-pill";
  pill.textContent = "Отдельные лимиты";
  head.append(title, pill);

  const grid = document.createElement("div");
  grid.className = "pv-plan-eco-grid";
  grid.append(
    createAppTile("desktop", "Prime Desktop", "Скачать установщик", onInstallApp),
    createAppTile("cli", "Prime CLI", "Установить в терминал", onInstallApp),
  );

  box.append(head, grid);
  return box;
}

function createSpecRow(label: string, value: string): HTMLLIElement {
  const li = document.createElement("li");

  const labelWrap = document.createElement("span");
  labelWrap.className = "pv-plan-spec-label";
  const check = document.createElement("span");
  check.className = "pv-plan-spec-check";
  check.append(createCheckSvg());
  const labelText = document.createElement("span");
  labelText.textContent = label;
  labelWrap.append(check, labelText);

  const valueEl = document.createElement("b");
  valueEl.textContent = value;

  li.append(labelWrap, valueEl);
  return li;
}

export function renderPlansView(
  overview: UiBillingOverview,
  elements: {
    balanceEl: HTMLElement;
    currentSubEl: HTMLElement;
    listEl: HTMLElement;
  },
  onSelectPlan: (plan: UiBillingPlan) => void,
  onInstallApp?: (app: "desktop" | "cli") => void,
): void {
  const { balanceEl, currentSubEl, listEl } = elements;
  balanceEl.textContent = formatRub(overview.balance);

  currentSubEl.replaceChildren();
  const subLeft = document.createElement("span");
  subLeft.className = "pv-sub-chip-left";
  const subDot = document.createElement("span");
  subDot.className = overview.currentPlan.id !== "free" ? "pv-sub-chip-dot is-paid" : "pv-sub-chip-dot";
  const subLabel = document.createElement("span");
  const subTitle = document.createElement("b");
  subTitle.textContent = overview.currentPlan.name || "Free";
  subLabel.append("Текущий тариф: ", subTitle);
  subLeft.append(subDot, subLabel);

  const subExpiry = document.createElement("span");
  if (overview.currentPlan.expiresAt) {
    const dt = new Date(overview.currentPlan.expiresAt);
    subExpiry.textContent = Number.isNaN(dt.getTime())
      ? ""
      : `Активен до ${dt.toLocaleDateString("ru-RU")}`;
  } else {
    subExpiry.textContent = overview.currentPlan.id === "free" ? "Базовый бесплатный доступ" : "Активен";
  }
  currentSubEl.append(subLeft, subExpiry);

  if (!overview.plans.length) {
    const empty = document.createElement("div");
    empty.className = "pv-plans-empty";
    empty.textContent = "Платные тарифы ещё не настроены на сервере.";
    listEl.replaceChildren(empty);
    return;
  }

  const plusPlan = overview.plans.find((item) => item.id.trim().toLowerCase() === "plus" || item.name.trim().toLowerCase() === "plus")
    ?? overview.plans[0]
    ?? null;
  const freeRef = overview.basePlan ?? null;

  const cards = overview.plans.map((plan, index) => {
    const isPlusBase = plusPlan ? plan.id === plusPlan.id : index === 0;
    const refPlan = isPlusBase ? freeRef : plusPlan;
    const refName = refPlan?.name?.trim() || (isPlusBase ? "Free" : "Plus");
    const isCurrent = plan.id === overview.currentPlan.id;
    const card = document.createElement("article");
    card.className = "pv-plan";
    card.style.setProperty("--d", `${index * 65}ms`);
    if (plan.recommended) card.classList.add("is-featured");
    if (isCurrent) card.classList.add("is-current");

    const top = document.createElement("div");
    top.className = "pv-plan-top";
    const nameEl = document.createElement("h3");
    nameEl.textContent = plan.name;
    top.append(nameEl);

    if (isCurrent) {
      const badge = document.createElement("span");
      badge.className = "pv-plan-badge is-current";
      badge.textContent = "Активен";
      top.append(badge);
    } else if (plan.recommended) {
      const badge = document.createElement("span");
      badge.className = "pv-plan-badge";
      badge.textContent = "Рекомендуем";
      top.append(badge);
    }

    const priceEl = document.createElement("div");
    priceEl.className = "pv-plan-price";
    const priceNum = document.createElement("b");
    priceNum.textContent = formatRub(plan.priceMonthly);
    const pricePeriod = document.createElement("span");
    pricePeriod.textContent = "/ 30 дн";
    priceEl.append(priceNum, pricePeriod);

    const specs = document.createElement("ul");
    specs.className = "pv-plan-specs";
    specs.append(
      createSpecRow(
        "Лимит 5 часов",
        formatRelativeWindowSpec(plan.tokensPer5h, plan.requestsPer5h, refPlan?.tokensPer5h ?? 0, refPlan?.requestsPer5h ?? 0, refName),
      ),
      createSpecRow(
        "Лимит 7 дней",
        formatRelativeWindowSpec(plan.tokensPerWeek, plan.requestsPerWeek, refPlan?.tokensPerWeek ?? 0, refPlan?.requestsPerWeek ?? 0, refName),
      ),
    );
    if (plan.monthlyEnabled) {
      specs.append(createSpecRow("Месячный лимит", formatWindowSpec(plan.tokensPerMonth, plan.requestsPerMonth)));
    }
    specs.append(
      createSpecRow("Системный промпт сервера", "Отключён"),
      createSpecRow("Доступ к новым моделям", "Открыт"),
    );

    const eco = createEcosystemBlock(onInstallApp);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pv-plan-btn";
    const btnText = document.createElement("span");
    btnText.textContent = isCurrent ? "Продлить на 30 дн" : "Выбрать тариф";
    const btnArrow = document.createElement("span");
    btnArrow.textContent = "→";
    btn.append(btnText, btnArrow);
    btn.addEventListener("click", () => onSelectPlan(plan));

    card.append(top, priceEl, specs, eco, btn);
    return card;
  });

  listEl.replaceChildren(...cards);
}
