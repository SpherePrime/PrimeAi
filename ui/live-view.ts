import { liveContent, liveMarkup } from "./live-content";
import { liveBlock, liveStatus, pendingClick, type LiveStatus } from "./live-state";

export function mountLive(root: HTMLElement, call: (method: string, params?: Record<string, unknown>) => Promise<unknown>, english: boolean): void {
  root.innerHTML = liveMarkup;
  let content = liveContent(english);
  let number: (n: number) => string;
  let resetTime: Intl.DateTimeFormat;
  function localize(en: boolean) {
    english = en;
    content = liveContent(en);
    root.lang = en ? "en" : "ru";
    number = new Intl.NumberFormat(root.lang).format;
    resetTime = new Intl.DateTimeFormat(root.lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    root.querySelectorAll<HTMLElement>("[data-live-copy]").forEach(element => {
      element.textContent = content.copy[element.dataset.liveCopy!];
    });
    instruction.placeholder = content.copy.placeholder;
  }
  const find = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#live-${id}`)!;
  const fieldset = root.querySelector("fieldset")!;
  const instruction = find<HTMLTextAreaElement>("instruction");
  const windowSource = find<HTMLInputElement>("active");
  const screenSource = find<HTMLInputElement>("primary");
  const retry = find<HTMLButtonElement>("retry");
  localize(english);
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
  let commandError: unknown;
  let presented: LiveStatus["pending"];

  function renderLimits(limits: LiveStatus["limits"]) {
    quotas.replaceChildren();
    quotas.hidden = !limits;
    if (!limits) return;
    const { t } = content;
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
    find("countdown").textContent = `${Math.ceil((click.expiresAt - now) / 1000)} ${content.t("s", "с")}`;
  }

  function options() {
    return { instruction: instruction.value.trim(), source: windowSource.checked ? "active" : "primary", voice: voice.checked, draw: draw.checked, actions: consent && actions.checked };
  }

  function render() {
    const { labels, t, error } = content;
    const state = snapshot?.state;
    const active = state === "running" || state === "paused";
    const block = liveBlock(snapshot?.limits, Date.now());
    const unavailable = !!block || snapshot?.error === "live_unavailable" || snapshot?.error === "live_disabled";
    const draft = options();
    const dirty = snapshot && (Object.keys(draft) as (keyof typeof draft)[]).some(key => snapshot?.[key] !== draft[key]);
    status.dataset.state = failed ? "error" : state ?? "loading";
    const ready = state === "idle" && snapshot?.armed;
    const label = failed ? labels.unknown : ready ? t("Astra access on", "Доступ Astra включён") : labels[state ?? "loading"];
    if (status.textContent !== label) status.textContent = label;
    const issue = commandError || (failed ? "bridge" : snapshot?.error || block || (snapshot && !snapshot.limits ? "quotas" : ""));
    const message = issue || state === "error" ? error(issue) : "";
    find("notice").hidden = !message;
    retry.disabled = busy;
    retry.hidden = active || issue === "invalid_instruction";
    find("length").textContent = `${instruction.value.length} / 2000`;
    if (find("error").textContent !== message) find("error").textContent = message;
    const armed = !!snapshot?.armed;
    find("arm-row").hidden = state !== "idle";
    arm.checked = armed;
    arm.disabled = busy || failed || (!armed && (unavailable || draft.actions));
    fieldset.disabled = busy || failed || !snapshot || (armed && !active);
    voice.disabled = draw.disabled = actions.disabled = fieldset.disabled;
    find("switch").hidden = !windowSource.checked;
    find("entire").hidden = windowSource.checked;
    find("armed").hidden = !armed || active;
    find("keys").hidden = !draft.actions;
    find("listen").hidden = !(draft.actions && draft.voice) && !(active && snapshot?.actions && snapshot.voice);
    function control(name: string, show: boolean, disabled = false) {
      const button = find<HTMLButtonElement>(name);
      button.hidden = !show;
      button.disabled = !show || busy || disabled || (name !== "stop" && failed);
    }
    control("start", !active && !failed && !armed, !snapshot || !draft.instruction || unavailable);
    control("stop", active || failed || armed);
    control("pause", state === "running");
    control("resume", state === "paused", unavailable || dirty);
    control("update", active && !!dirty, !draft.instruction);
    displayClick();
  }

  function receive(next: LiveStatus, method: string) {
    const languageChanged = (next.locale === "ru" && english) || (next.locale === "intl" && !english);
    if (languageChanged) localize(next.locale === "intl");
    const { t } = content;
    const active = next.state === "running" || next.state === "paused";
    const newSession = !snapshot || snapshot.startedAt !== next.startedAt || active !== ["running", "paused"].includes(snapshot.state);
    if (snapshot && instruction.value.trim() === snapshot.instruction && next.instruction !== snapshot.instruction) {
      instruction.value = next.instruction;
    }
    if (newSession || (!next.error && ["start", "update", "stop"].includes(method))) {
      instruction.value = next.instruction;
      windowSource.checked = next.source === "active";
      screenSource.checked = !windowSource.checked;
      draw.checked = next.draw;
      consent = actions.checked = active && next.actions;
    }
    voice.checked = next.voice;
    if (method === "voice" && next.error === "voice_save_failed") commandError = next.error;
    if (languageChanged || newSession || JSON.stringify(snapshot?.limits) !== JSON.stringify(next.limits)) renderLimits(next.limits);
    snapshot = next;
    find("stats").textContent = active || next.frames ? `${t("Frames", "Кадры")}: ${number(next.frames)} · ${t("Tokens", "Токены")}: ${number(next.tokens)}` : "";
  }

  async function request(method: string, params?: Record<string, unknown>) {
    const poll = method === "status" && !params?.refresh;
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
      if (method === "voice") voice.checked = !!snapshot?.voice;
      if (!poll) commandError = reason || "bridge";
    } finally {
      if (poll) polling = false;
      else busy = false;
      if (current === revision && root.contains(status)) render();
    }
  }

  voice.onclick = event => {
    if (!event.isTrusted) return event.preventDefault();
    void request("voice", { enabled: voice.checked });
  };
  arm.onclick = event => {
    if (!event.isTrusted) return event.preventDefault();
    void request("arm", { enabled: arm.checked, source: windowSource.checked ? "active" : "primary", draw: draw.checked, voice: voice.checked });
  };
  actions.onclick = event => {
    if (!event.isTrusted) event.preventDefault();
    else consent = actions.checked;
  };
  retry.onclick = event => {
    if (event.isTrusted) void request("status", { refresh: true });
  };
  root.oninput = render;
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
