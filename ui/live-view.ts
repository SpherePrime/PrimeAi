import { liveContent } from "./live-content";
import { liveBlock, liveStatus, pendingClick, type LiveStatus } from "./live-state";

export function mountLive(root: HTMLElement, call: (method: string, params?: Record<string, unknown>) => Promise<unknown>, english: boolean): void {
  const { t, labels, error, markup } = liveContent(english);
  const locale = english ? "en" : "ru";
  const number = new Intl.NumberFormat(locale).format;
  const resetTime = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  root.lang = locale;
  root.innerHTML = markup;
  const find = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#live-${id}`)!;
  const fieldset = root.querySelector("fieldset")!;
  const instruction = find<HTMLTextAreaElement>("instruction");
  const source = find<HTMLSelectElement>("source");
  const voice = find<HTMLInputElement>("voice");
  const draw = find<HTMLInputElement>("draw");
  const actions = find<HTMLInputElement>("actions");
  const arm = find<HTMLInputElement>("arm");
  const status = find("status");
  const quotas = find("quotas");
  const confirmation = find("confirm");
  let snapshot: LiveStatus | undefined;
  let consent = false;
  let busy = false;
  let polling = false;
  let revision = 0;
  let failed = false;
  let commandError = "";
  let presented: LiveStatus["pending"];

  function renderLimits(limits: LiveStatus["limits"]) {
    quotas.replaceChildren();
    if (!limits) {
      quotas.textContent = t("Live limits unavailable", "Нет данных о лимитах Live");
      return;
    }
    for (const period of ["5h", "7d"] as const) {
      const limit = limits[`limit${period}`];
      const used = limits[`used${period}`];
      const reset = limits[`reset${period}`];
      const label = period === "5h" ? t("5 hours", "5 часов") : t("7 days", "7 дней");
      const row = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = `${label} · ${number(used)} / ${number(limit)} ${t("tokens", "токенов")}`;
      row.append(heading);
      if (limit) {
        const bar = document.createElement("progress");
        bar.setAttribute("aria-label", heading.textContent);
        bar.max = limit;
        bar.value = used;
        row.append(bar);
        if (reset > 0) row.append(`${t("Resets", "Сброс")}: ${resetTime.format(reset)}`);
      }
      quotas.append(row);
    }
  }

  function displayClick() {
    const now = Date.now();
    const click = !failed && snapshot && actions.checked && consent ? pendingClick(snapshot, now) : undefined;
    confirmation.hidden = !click;
    if (!click) {
      presented = undefined;
      return;
    }
    if (click.id !== presented?.id || click.text !== presented.text || click.expiresAt !== presented.expiresAt) {
      presented = click;
      find("click").textContent = click.text;
      for (const allow of [false, true]) {
        const old = find<HTMLButtonElement>(allow ? "allow" : "deny");
        const button = old.cloneNode(true) as HTMLButtonElement;
        old.replaceWith(button);
        button.onclick = event => {
          if (event.isTrusted && !busy && !failed && click === presented && click.expiresAt > Date.now()) {
            void request("confirm", { id: click.id, allow });
          }
        };
      }
    }
    find<HTMLButtonElement>("allow").disabled = find<HTMLButtonElement>("deny").disabled = busy;
    find("countdown").textContent = `${Math.ceil((click.expiresAt - now) / 1000)} ${t("s", "с")}`;
  }

  function options() {
    return { instruction: instruction.value.trim(), source: source.value, voice: voice.checked, draw: draw.checked, actions: consent && actions.checked };
  }

  function render() {
    const state = snapshot?.state;
    const active = state === "running" || state === "paused";
    const block = liveBlock(snapshot?.limits, Date.now());
    const draft = options();
    const dirty = snapshot && (Object.keys(draft) as (keyof typeof draft)[]).some(key => snapshot?.[key] !== draft[key]);
    status.dataset.state = failed ? "error" : state ?? "loading";
    const ready = state === "idle" && snapshot?.armed;
    const label = failed ? labels.unknown : ready ? t("Astra access on", "Доступ Astra включён") : labels[state ?? "loading"];
    if (status.textContent !== label) status.textContent = label;
    const issue = failed ? "bridge" : snapshot?.error || block;
    const message = commandError || (issue || state === "error" ? error(issue) : "");
    if (find("error").textContent !== message) find("error").textContent = message;
    const armed = !!snapshot?.armed;
    find("arm-row").hidden = state !== "idle";
    arm.checked = armed;
    arm.disabled = busy || failed || (!armed && (!!block || draft.actions));
    fieldset.disabled = busy || failed || !snapshot || (armed && !active);
    find("switch").hidden = source.value !== "active";
    find("keys").hidden = !draft.actions;
    function control(name: string, show: boolean, disabled = false) {
      const button = find<HTMLButtonElement>(name);
      button.hidden = !show;
      button.disabled = !show || busy || disabled || (name !== "stop" && failed);
    }
    control("start", !active && !failed && !armed, !snapshot || !draft.instruction || !!block);
    control("stop", active || failed || state === "error" || armed);
    control("pause", state === "running");
    control("resume", state === "paused", !!block || dirty);
    control("update", active && !!dirty, !draft.instruction);
    displayClick();
  }

  function receive(next: LiveStatus, method: string) {
    const active = next.state === "running" || next.state === "paused";
    const newSession = !snapshot || snapshot.startedAt !== next.startedAt || active !== ["running", "paused"].includes(snapshot.state);
    if (snapshot && instruction.value.trim() === snapshot.instruction && next.instruction !== snapshot.instruction) {
      instruction.value = next.instruction;
    }
    if (newSession || (!next.error && ["start", "update", "stop"].includes(method))) {
      instruction.value = next.instruction;
      source.value = next.source;
      voice.checked = next.voice;
      draw.checked = next.draw;
      consent = actions.checked = active && next.actions;
    }
    if (newSession || JSON.stringify(snapshot?.limits) !== JSON.stringify(next.limits)) renderLimits(next.limits);
    snapshot = next;
    find("stats").textContent = active || next.frames ? `${t("Frames", "Кадры")}: ${number(next.frames)} · ${t("Tokens", "Токены")}: ${number(next.tokens)}` : "";
  }

  async function request(method: string, params?: Record<string, unknown>) {
    const poll = method === "status";
    if (busy || (poll && polling)) return;
    if (poll) polling = true;
    else {
      revision++;
      busy = true;
      commandError = "";
      render();
    }
    const current = revision;
    try {
      const result = await call(`live.${method}`, params);
      if (current !== revision || !root.isConnected || !root.contains(status)) return;
      receive(liveStatus(result), method);
      failed = false;
    } catch (reason) {
      if (current !== revision) return;
      failed = true;
      if (!poll) commandError = error(reason);
    } finally {
      if (poll) polling = false;
      else busy = false;
      if (current === revision && root.contains(status)) render();
    }
  }

  arm.onclick = event => {
    if (!event.isTrusted) return event.preventDefault();
    void request("arm", { enabled: arm.checked, source: source.value, draw: draw.checked, voice: voice.checked });
  };
  actions.onclick = event => {
    if (!event.isTrusted) event.preventDefault();
    else consent = actions.checked;
  };
  fieldset.oninput = render;
  for (const method of ["start", "stop", "pause", "resume", "update"]) {
    find<HTMLButtonElement>(method).onclick = event => {
      if (!event.isTrusted) return;
      void request(method, method === "start" || method === "update" ? options() : undefined);
    };
  }
  render();
  void request("status");
  const timer = window.setInterval(() => {
    if (!root.isConnected || !root.contains(status)) return window.clearInterval(timer);
    if (document.hidden || root.closest("[hidden]")) return;
    displayClick();
    void request("status");
  }, 1000);
}
