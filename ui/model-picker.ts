import { swapText } from "./motion";

export interface ModelOption {
  id: string;
  name: string;
  isAuto?: boolean;
  subtitle?: string;
  supportsVision?: boolean;
  locked?: boolean;
  planLabel?: string | null;
  badge?: string;
  badgeTone?: "cheap" | "normal" | "heavy";
}

function createSvgIcon(kind: "vision" | "lock" | "bolt" | "check"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  if (kind === "vision") {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z");
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "2.75");
    svg.append(path, circle);
  } else if (kind === "lock") {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "5");
    rect.setAttribute("y", "11");
    rect.setAttribute("width", "14");
    rect.setAttribute("height", "10");
    rect.setAttribute("rx", "2.5");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M8 11V7.5a4 4 0 0 1 8 0V11");
    svg.append(rect, path);
  } else if (kind === "bolt") {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M13 2 4 14h7l-1 8 9-12h-7l1-8Z");
    svg.append(path);
  } else {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M5 12.5 9.5 17 19 7");
    svg.append(path);
  }
  return svg;
}

function createBadge(text: string, tone?: "cheap" | "normal" | "heavy"): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = "model-badge";
  if (tone === "cheap") el.classList.add("tone-cheap");
  if (tone === "heavy") el.classList.add("tone-heavy");
  el.textContent = text;
  return el;
}

function createTag(kind: "vision" | "lock", label: string, iconOnly = false): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = `model-tag ${kind === "vision" ? "is-vision" : "is-lock"}`;
  if (iconOnly) {
    el.classList.add("is-icon-only");
    el.title = label;
    el.setAttribute("aria-label", label);
  }
  el.append(createSvgIcon(kind));
  if (!iconOnly) {
    const text = document.createElement("span");
    text.textContent = label;
    el.append(text);
  }
  return el;
}

export interface ModelPickerOptions {
  allowEmpty?: boolean;
  emptyLabel?: string;
  onSelect: (modelId: string, modelName: string) => void;
  onLockedClick?: (model: ModelOption) => void;
}

export class ModelPicker {
  private readonly trigger: HTMLButtonElement;
  private readonly value: HTMLElement;
  private readonly triggerBadges: HTMLElement | null;
  private readonly menu: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly list: HTMLElement;
  private readonly empty: HTMLElement;
  private models: ModelOption[] = [];
  private selectedId = "";
  private isOpen = false;
  private busy = false;

  constructor(private readonly root: HTMLElement, private readonly options: ModelPickerOptions) {
    this.trigger = root.querySelector<HTMLButtonElement>("[data-picker-trigger]")!;
    this.value = root.querySelector<HTMLElement>("[data-picker-value]")!;
    this.triggerBadges = root.querySelector<HTMLElement>("[data-picker-badges]");
    this.menu = root.querySelector<HTMLElement>("[data-picker-menu]")!;
    this.search = root.querySelector<HTMLInputElement>("[data-picker-search]")!;
    this.list = root.querySelector<HTMLElement>("[data-picker-options]")!;
    let emptyEl = root.querySelector<HTMLElement>("[data-picker-empty]");
    if (!emptyEl) {
      emptyEl = document.createElement("p");
      emptyEl.className = "model-empty";
      emptyEl.textContent = "Ничего не найдено";
      emptyEl.hidden = true;
      this.menu.append(emptyEl);
    }
    this.empty = emptyEl;
    this.trigger.addEventListener("click", () => { if (this.isOpen) this.close(); else this.open(); });
    this.search.addEventListener("input", () => { this.render(); });
    this.search.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); this.close(); } });
    document.addEventListener("pointerdown", (event) => { if (this.isOpen && !this.root.contains(event.target as Node)) this.close(); });
    document.addEventListener("keydown", (event) => { if (this.isOpen && event.key === "Escape") this.close(); });
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.syncTrigger();
  }

  setModels(models: ModelOption[], selectedId: string): void {
    const ordered = [...models].sort((left, right) => {
      const leftRank = left.isAuto ? 0 : left.locked ? 1 : 2;
      const rightRank = right.isAuto ? 0 : right.locked ? 1 : 2;
      return leftRank - rightRank;
    });
    this.models = this.options.allowEmpty
      ? [{ id: "", name: this.options.emptyLabel || "Автоматически", isAuto: true, subtitle: "Выбор оптимальной модели" }, ...ordered]
      : ordered;
    this.selectedId = selectedId;
    this.syncTrigger();
    this.render();
  }

  open(): void {
    if (this.trigger.disabled || this.isOpen) return;
    this.isOpen = true;
    this.root.classList.add("open");
    this.menu.hidden = false;
    this.trigger.setAttribute("aria-expanded", "true");
    this.search.value = "";
    this.render();
    this.search.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.remove("open");
    this.menu.hidden = true;
    this.trigger.setAttribute("aria-expanded", "false");
    this.trigger.focus();
  }

  private syncTrigger(): void {
    const selected = this.models.find((m) => m.id === this.selectedId);
    const hasModels = this.models.length > 0;
    swapText(this.value, hasModels ? (selected?.name ?? this.selectedId) : "Модели недоступны");
    if (this.triggerBadges) {
      this.triggerBadges.replaceChildren();
      if (hasModels && selected) {
        if (selected.supportsVision) {
          this.triggerBadges.append(createTag("vision", "Поддерживает изображения", true));
        }
        if (selected.locked) {
          this.triggerBadges.append(createTag("lock", selected.planLabel || "Подписка"));
        }
        if (selected.badge) {
          this.triggerBadges.append(createBadge(selected.badge, selected.badgeTone));
        }
      }
      this.triggerBadges.hidden = this.triggerBadges.childElementCount === 0;
    }
    this.trigger.disabled = this.busy || !hasModels;
  }

  private render(): void {
    const query = this.search.value.trim().toLowerCase();
    const visible = query
      ? this.models.filter((m) =>
        m.name.toLowerCase().includes(query)
        || m.id.toLowerCase().includes(query)
        || (m.planLabel ?? "").toLowerCase().includes(query))
      : this.models;

    this.list.replaceChildren();
    let lastGroup: "auto" | "locked" | "free" | null = null;
    const hasBothGroups = visible.some((m) => m.locked) && visible.some((m) => !m.isAuto && !m.locked);
    visible.forEach((model) => {
      const group: "auto" | "locked" | "free" = model.isAuto ? "auto" : model.locked ? "locked" : "free";
      if (group !== lastGroup) {
        if (lastGroup === "auto") {
          const divider = document.createElement("div");
          divider.className = "model-menu-divider";
          this.list.append(divider);
        }
        if (hasBothGroups && group === "locked") {
          const label = document.createElement("div");
          label.className = "model-menu-section";
          label.textContent = "Доступны по подписке";
          this.list.append(label);
        } else if (hasBothGroups && group === "free") {
          const label = document.createElement("div");
          label.className = "model-menu-section";
          label.textContent = "Доступны сейчас";
          this.list.append(label);
        }
        lastGroup = group;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "model-option";
      if (model.isAuto) btn.classList.add("is-auto");
      if (model.locked) btn.classList.add("is-locked");
      btn.setAttribute("role", "option");
      const active = model.id === this.selectedId;
      btn.setAttribute("aria-selected", String(active));

      const left = document.createElement("span");
      left.className = "model-option-main";

      const titleRow = document.createElement("span");
      titleRow.className = "model-option-title-row";
      if (model.isAuto) {
        const icon = document.createElement("span");
        icon.className = "model-auto-icon";
        icon.append(createSvgIcon("bolt"));
        titleRow.append(icon);
      }
      const title = document.createElement("span");
      title.className = "model-option-name";
      title.textContent = model.name;
      titleRow.append(title);
      left.append(titleRow);

      if (model.subtitle || model.supportsVision || model.locked) {
        const metaRow = document.createElement("span");
        metaRow.className = "model-option-tags";
        if (model.subtitle) {
          const sub = document.createElement("span");
          sub.className = "model-option-sub";
          sub.textContent = model.subtitle;
          metaRow.append(sub);
        }
        if (model.supportsVision) {
          metaRow.append(createTag("vision", "Зрение"));
        }
        if (model.locked) {
          metaRow.append(createTag("lock", model.planLabel ? `Тариф ${model.planLabel}` : "По подписке"));
        }
        left.append(metaRow);
      }

      const right = document.createElement("span");
      right.className = "model-option-right";
      if (model.badge) {
        right.append(createBadge(model.badge, model.badgeTone));
      }
      if (active) {
        const check = document.createElement("span");
        check.className = "model-check";
        check.append(createSvgIcon("check"));
        right.append(check);
      }

      btn.append(left, right);
      btn.addEventListener("click", () => {
        if (model.locked && this.options.onLockedClick) {
          this.close();
          this.options.onLockedClick(model);
          return;
        }
        this.selectedId = model.id;
        this.syncTrigger();
        this.close();
        this.options.onSelect(model.id, model.name);
      });
      this.list.append(btn);
    });

    this.empty.hidden = visible.length > 0;
  }
}
