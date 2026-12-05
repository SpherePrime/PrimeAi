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

export interface UiBillingOverview {
  plans: UiBillingPlan[];
  currentPlan: {
    id: string;
    name: string;
    expiresAt: string | null;
  };
  balance: number;
}

function formatRub(amount: number): string {
  const n = Number(amount) || 0;
  return Number.isInteger(n) ? `${n.toLocaleString("ru-RU")} ₽` : `${n.toFixed(2)} ₽`;
}

function formatWindowSpec(tokens: number, requests: number): string {
  if (tokens <= 0 && requests <= 0) return "Без ограничений";
  const parts: string[] = [];
  if (tokens > 0) parts.push(`${formatTokenAmount(tokens)} ток.`);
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

  const cards = overview.plans.map((plan, index) => {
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
      createSpecRow("Лимит 5 часов", formatWindowSpec(plan.tokensPer5h, plan.requestsPer5h)),
      createSpecRow("Лимит 7 дней", formatWindowSpec(plan.tokensPerWeek, plan.requestsPerWeek)),
      createSpecRow(
        "Месячный лимит",
        plan.monthlyEnabled
          ? formatWindowSpec(plan.tokensPerMonth, plan.requestsPerMonth)
          : "Нет ограничения",
      ),
      createSpecRow("Учёт кэша", plan.cacheTokenWeightPercent > 0 ? `${plan.cacheTokenWeightPercent}%` : "0% (бесплатно)"),
      createSpecRow("Системный промпт сервера", "Отключён"),
    );

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pv-plan-btn";
    const btnText = document.createElement("span");
    btnText.textContent = isCurrent ? "Продлить на 30 дн" : "Выбрать тариф";
    const btnArrow = document.createElement("span");
    btnArrow.textContent = "→";
    btn.append(btnText, btnArrow);
    btn.addEventListener("click", () => onSelectPlan(plan));

    card.append(top, priceEl, specs, btn);
    return card;
  });

  listEl.replaceChildren(...cards);
}
