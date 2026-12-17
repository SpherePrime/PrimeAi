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

export interface UiTokenDiscountTier {
  minTokens: number;
  discountPercent: number;
}

export interface UiTokenPricingConfig {
  enabled?: boolean;
  pricePerMillionRub: number;
  minAmountRub: number;
  maxAmountRub: number;
  discountTiers: UiTokenDiscountTier[];
}

export interface UiTokenBillingConfig {
  pricing: UiTokenPricingConfig;
  tokenBalance: number;
  balance: number;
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

function computeLocalTokenQuote(amountRub: number, pricing: UiTokenPricingConfig) {
  const pricePerM = pricing.pricePerMillionRub > 0 ? pricing.pricePerMillionRub : 250;
  const baseTokens = Math.floor((amountRub / pricePerM) * 1_000_000);
  const tiers = [...(pricing.discountTiers ?? [])]
    .filter((t) => t.minTokens > 0 && t.discountPercent > 0 && t.discountPercent <= 90)
    .sort((a, b) => a.minTokens - b.minTokens);
  let appliedTier: UiTokenDiscountTier | null = null;
  let nextTier: UiTokenDiscountTier | null = null;
  for (let i = 0; i < tiers.length; i += 1) {
    if (baseTokens >= tiers[i].minTokens) {
      appliedTier = tiers[i];
    } else if (!nextTier) {
      nextTier = tiers[i];
    }
  }
  const discountPercent = appliedTier ? appliedTier.discountPercent : 0;
  const effectivePrice = Math.max(0.01, Math.round(pricePerM * (1 - discountPercent / 100) * 100) / 100);
  const totalTokens = Math.floor((amountRub / effectivePrice) * 1_000_000);
  const bonusTokens = Math.max(0, totalTokens - baseTokens);
  return {
    amountRub,
    basePricePerMillion: pricePerM,
    effectivePricePerMillion: effectivePrice,
    discountPercent,
    baseTokens,
    bonusTokens,
    totalTokens,
    nextTier,
  };
}

export function buildTokenTopupSection(
  tokenConfig: UiTokenBillingConfig,
  onSelectPlan: (plan: UiBillingPlan) => void,
): HTMLElement {
  const { pricing } = tokenConfig;
  const minRub = Math.ceil(pricing.minAmountRub);
  const maxRub = Math.floor(pricing.maxAmountRub);
  let selectedRub = Math.min(maxRub, Math.max(minRub, 500));

  const section = document.createElement("section");
  section.id = "pv-token-topup";
  section.setAttribute("aria-label", "Пополнение API-токенов");

  if (pricing.enabled === false) {
    section.classList.add("is-disabled");
    const box = document.createElement("div");
    box.className = "pv-token-disabled";
    const title = document.createElement("strong");
    title.textContent = "Продажа API-токенов временно отключена";
    const desc = document.createElement("p");
    desc.textContent = "Покупка пакетов токенов сейчас приостановлена. Вы можете пользоваться лимитами подписки или уже купленным балансом.";
    box.append(title, desc);
    section.append(box);
    return section;
  }

  const controls = document.createElement("div");
  controls.className = "pv-token-controls";

  const sliderRow = document.createElement("div");
  sliderRow.className = "pv-token-slider-row";

  const slider = document.createElement("input");
  slider.type = "range";
  slider.className = "pv-token-slider";
  slider.min = String(minRub);
  slider.max = String(maxRub);
  slider.step = "1";
  slider.setAttribute("aria-label", "Сумма пополнения в рублях");
  slider.value = String(selectedRub);

  const amountInputWrap = document.createElement("div");
  amountInputWrap.className = "pv-token-amount-box";
  const amountInput = document.createElement("input");
  amountInput.type = "number";
  amountInput.className = "pv-token-amount-input";
  amountInput.min = String(minRub);
  amountInput.max = String(maxRub);
  amountInput.step = "1";
  amountInput.required = true;
  amountInput.setAttribute("aria-label", "Точная сумма в рублях");
  amountInput.value = String(selectedRub);
  const rubSuffix = document.createElement("span");
  rubSuffix.textContent = "₽";
  amountInputWrap.append(amountInput, rubSuffix);

  const amountLabel = document.createElement("span");
  amountLabel.textContent = "Сумма пополнения";
  sliderRow.append(amountLabel, amountInputWrap);

  const presets = document.createElement("div");
  presets.className = "pv-token-presets";
  const presetValues = [100, 500, 1250, 2500, 5000].filter((v) => v >= minRub && v <= pricing.maxAmountRub);

  const summary = document.createElement("div");
  summary.className = "pv-token-summary";
  const summaryLeft = document.createElement("div");
  summaryLeft.className = "pv-token-summary-main";
  const tokensOut = document.createElement("div");
  tokensOut.className = "pv-token-out";
  const tokensMeta = document.createElement("div");
  tokensMeta.className = "pv-token-meta";
  const bonus = document.createElement("span");
  bonus.className = "pv-token-bonus";
  summaryLeft.append(tokensOut, tokensMeta, bonus);

  const discountBadge = document.createElement("span");
  discountBadge.className = "pv-token-discount-badge";
  discountBadge.hidden = true;

  const buyBtn = document.createElement("button");
  buyBtn.type = "button";
  buyBtn.className = "pv-plan-btn pv-token-buy-btn";

  summary.append(summaryLeft, discountBadge);

  function updateUI(rub: number) {
    buyBtn.disabled = false;
    selectedRub = rub;
    slider.value = String(selectedRub);
    amountInput.value = String(selectedRub);
    const pct = Math.max(0, Math.min(100, ((Math.min(maxRub, selectedRub) - minRub) / Math.max(1, maxRub - minRub)) * 100));
    slider.style.setProperty("--p", `${pct}%`);

    const quote = computeLocalTokenQuote(selectedRub, pricing);
    tokensOut.textContent = `+${quote.totalTokens.toLocaleString("ru-RU")} токенов`;
    const parts = [`${formatRub(quote.effectivePricePerMillion)} за 1 млн`];
    bonus.hidden = quote.bonusTokens === 0;
    bonus.textContent = `В том числе бонус: +${quote.bonusTokens.toLocaleString("ru-RU")}`;
    if (quote.nextTier) {
      const needRub = Math.ceil((quote.nextTier.minTokens / 1_000_000) * pricing.pricePerMillionRub) - selectedRub;
      if (needRub > 0) {
        parts.push(`ещё ${formatRub(needRub)} до скидки −${quote.nextTier.discountPercent}%`);
      }
    }
    tokensMeta.textContent = parts.join(" · ");

    if (quote.discountPercent > 0) {
      discountBadge.hidden = false;
      discountBadge.textContent = `Скидка −${quote.discountPercent}%`;
    } else {
      discountBadge.hidden = true;
    }

    buyBtn.replaceChildren();
    const t = document.createElement("span");
    t.textContent = `Пополнить за ${formatRub(selectedRub)}`;
    const a = document.createElement("span");
    a.textContent = "→";
    buyBtn.append(t, a);

    for (const child of Array.from(presets.children)) {
      if (child instanceof HTMLButtonElement) {
        child.classList.toggle("is-active", Number(child.dataset.amount) === selectedRub);
      }
    }
  }

  for (const val of presetValues) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "pv-token-preset";
    chip.dataset.amount = String(val);
    chip.textContent = formatRub(val);
    chip.addEventListener("click", () => updateUI(val));
    presets.append(chip);
  }

  slider.addEventListener("input", () => updateUI(Number(slider.value)));
  amountInput.addEventListener("input", () => {
    const parsed = Number(amountInput.value);
    if (amountInput.validity.valid) {
      updateUI(parsed);
    } else {
      bonus.hidden = true;
      buyBtn.disabled = true;
      buyBtn.textContent = "Введите сумму";
      tokensOut.textContent = `От ${formatRub(minRub)} до ${formatRub(maxRub)}`;
      tokensMeta.textContent = "Укажите целое число рублей";
      discountBadge.hidden = true;
      presets.querySelector(".is-active")?.classList.remove("is-active");
    }
  });

  buyBtn.addEventListener("click", () => {
    const quote = computeLocalTokenQuote(selectedRub, pricing);
    onSelectPlan({
      id: "tokens",
      name: `Пополнение ${formatTokenAmount(quote.totalTokens)} токенов`,
      priceMonthly: selectedRub,
      recommended: false,
      requestsPer5h: 0,
      tokensPer5h: 0,
      requestsPerWeek: 0,
      tokensPerWeek: 0,
      monthlyEnabled: false,
      requestsPerMonth: 0,
      tokensPerMonth: 0,
      cacheTokenWeightPercent: 0,
    });
  });

  controls.append(sliderRow, slider);
  if (presetValues.length) controls.append(presets);
  section.append(controls, summary, buyBtn);
  updateUI(selectedRub);
  return section;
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

  listEl.dataset.count = String(overview.plans.length);
  listEl.replaceChildren(...cards);
}
