export interface SteamModel { id: string; name: string }

export function menuBounds(anchor: Pick<DOMRect, "top" | "bottom" | "left" | "width">, width: number, height: number) {
  const margin = 8;
  const gap = 6;
  const menuWidth = Math.min(Math.max(260, anchor.width), width - margin * 2);
  const above = anchor.top - margin - gap;
  const below = height - anchor.bottom - margin - gap;
  const up = below < 240 && above > below;
  return {
    left: Math.max(margin, Math.min(anchor.left, width - menuWidth - margin)),
    width: menuWidth,
    maxHeight: Math.min(260, up ? above : below),
    top: up ? "auto" : `${anchor.bottom + gap}px`,
    bottom: up ? `${height - anchor.top + gap}px` : "auto",
  };
}

export function createSteamPicker(field: HTMLElement, automaticLabel: string, select: (id: string) => Promise<void>) {
  const button = field.querySelector("button")!;
  const label = field.querySelector("span")!;
  const menu = document.createElement("div");
  menu.className = "steam-menu";
  menu.id = `${button.id}-list`;
  menu.hidden = true;
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-labelledby", label.id);
  field.append(menu);
  button.setAttribute("role", "combobox");
  button.setAttribute("aria-controls", menu.id);
  button.setAttribute("aria-labelledby", `${label.id} ${button.id}`);
  button.setAttribute("aria-expanded", "false");

  let models: SteamModel[] = [];
  let selected = 0;
  let active = 0;
  let listeners: AbortController | undefined;
  let prefix = "";
  let typedAt = 0;

  function close() {
    listeners?.abort();
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
    prefix = "";
  }

  function position() {
    const rect = button.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    if (rect.bottom <= 0 || rect.top >= innerHeight) return close();
    const bounds = menuBounds(rect, width, innerHeight);
    Object.assign(menu.style, {
      left: `${bounds.left}px`, width: `${bounds.width}px`, maxHeight: `${bounds.maxHeight}px`,
      top: bounds.top, bottom: bounds.bottom,
    });
  }

  function highlight(index: number) {
    menu.children[active]?.classList.remove("active");
    active = index;
    const item = menu.children[active] as HTMLElement;
    item.classList.add("active");
    button.setAttribute("aria-activedescendant", item.id);
    item.scrollIntoView({ block: "nearest" });
  }

  function open() {
    if (!menu.hidden || !models.length || button.disabled) return;
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    listeners = new AbortController();
    const { signal } = listeners;
    const closeOutside = (event: Event) => {
      if (!field.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", closeOutside, { signal });
    document.addEventListener("click", closeOutside, { signal });
    window.addEventListener("resize", position, { signal });
    window.addEventListener("scroll", position, { signal });
    window.addEventListener("blur", close, { signal });
    position();
    highlight(selected);
  }

  async function choose(index: number) {
    close();
    if (selected !== index) await select(models[index].id);
    if (document.activeElement === document.body) button.focus({ preventScroll: true });
  }

  button.onclick = () => menu.hidden ? open() : close();
  button.onblur = close;
  menu.onmousedown = event => event.preventDefault();
  button.onkeydown = event => {
    if (event.ctrlKey || event.metaKey) return;
    const key = event.key;
    if (key === "Tab") return close();
    if (key === "Escape") {
      if (menu.hidden) return;
      event.preventDefault();
      close();
      return;
    }
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (menu.hidden) open();
      else void choose(active);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key) && key.length !== 1) return;
    event.preventDefault();
    open();
    if (key === "ArrowDown") highlight(Math.min(models.length - 1, active + 1));
    else if (key === "ArrowUp") highlight(Math.max(0, active - 1));
    else if (key === "Home") highlight(0);
    else if (key === "End") highlight(models.length - 1);
    else {
      const now = performance.now();
      prefix = (now - typedAt < 700 ? prefix : "") + key.toLowerCase();
      typedAt = now;
      const match = models.findIndex(model => model.name.toLowerCase().startsWith(prefix));
      if (match >= 0) highlight(match);
    }
  };

  function update(items: SteamModel[], selectedId: string, autoId: string) {
    close();
    field.hidden = !items.length;
    models = [{ id: autoId, name: automaticLabel }, ...items.filter(item => item.id !== autoId)];
    selected = Math.max(0, models.findIndex(item => item.id === selectedId));
    button.title = button.textContent = models[selected].name;
    menu.replaceChildren(...models.map((item, index) => {
      const option = document.createElement("div");
      option.id = `${menu.id}-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(index === selected));
      option.textContent = item.name;
      option.onclick = () => void choose(index);
      return option;
    }));
  }

  return { update, close };
}
