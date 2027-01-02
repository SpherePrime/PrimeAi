import { mountLive } from "./live-view";
import { renderSteamLimits, type SteamLimits } from "./steam-limits";
import { createSteamPicker, type SteamModel } from "./steam-picker";
import { linkStatus, russianLocale, steamErrorText, type SteamStatus } from "./steam-status";

interface SteamState extends SteamStatus {
  distribution: "steam";
  locale?: string;
  hasIdentity: boolean;
  limits: SteamLimits | null;
  models: SteamModel[];
  imageModels: SteamModel[];
  videoModels: SteamModel[];
  selectedModelId: string;
  imageModelId: string;
  videoModelId: string;
  automaticModelId: string;
}

type Bridge = (method: string, params?: Record<string, unknown>) => Promise<SteamState>;

export function formatCode(value: string) {
  const code = value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8);
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function mountSteam(root: HTMLElement, locale: string | undefined, call: Bridge, initial?: { state: SteamState; method: string }) {
  const retainedLive = root.querySelector<HTMLElement>(".live-panel");
  const focused = document.activeElement instanceof HTMLElement && retainedLive?.contains(document.activeElement) ? document.activeElement : null;
  const ru = russianLocale(locale);
  document.documentElement.lang = ru ? "ru" : "en";
  root.removeAttribute("role");
  root.removeAttribute("id");
  root.className = "pv steam";
  root.innerHTML = `
    <div class="pv-backdrop" aria-hidden="true"><div class="pv-grid"></div><div class="pv-glow pv-glow-a"></div></div>
    <header class="pv-top">
      <div class="pv-brand"><svg class="pv-mark" viewBox="0 0 36 36" aria-hidden="true"><g transform="translate(8 2) skewX(-20)"><rect y="7" width="7" height="22" rx="2"/><rect x="11" width="7" height="32" rx="2"/><rect x="22" y="7" width="7" height="22" rx="2"/></g></svg><span class="pv-word"><b>Prime</b>AI</span></div>
      <button class="ghost" id="sync"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></svg>${ru ? "Обновить" : "Refresh"}</button>
    </header>
    <p id="notice" role="status"></p>
    <section id="identity" hidden><h1>${ru ? "Войдите в Astra" : "Sign in to Astra"}</h1>${ru ? "После входа нажмите «Обновить»." : "Once signed in, press Refresh."}</section>
    <div id="access" hidden>
      <h1>${ru ? "Лимиты использования" : "Usage limits"}</h1>
      <div id="windows"></div>
      <section id="settings">
        <h2>${ru ? "Модели" : "Models"}</h2>
        <div class="steam-models">
          <div><span id="chat-label">${ru ? "Чат" : "Chat"}</span><button id="chat"></button></div>
          <div><span id="image-label">${ru ? "Изображения" : "Images"}</span><button id="image"></button></div>
          <div><span id="video-label">${ru ? "Видео" : "Video"}</span><button id="video"></button></div>
        </div>
      </section>
      <section class="pv-card live-panel" aria-labelledby="live-title"></section>
      <details class="steam-link" hidden>
        <summary>${ru ? "Привязать аккаунт PrimeAI" : "Link PrimeAI account"}<span>${ru ? "Необязательно" : "Optional"}</span></summary>
        <form>
          <label for="code">${ru ? "Одноразовый код" : "One-time code"}</label>
          <div><input id="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" aria-describedby="notice" />
          <button class="primary">${ru ? "Привязать" : "Link account"}</button></div>
        </form>
      </details>
      <section class="steam-account" hidden>
        <div><h2>${ru ? "Аккаунт PrimeAI" : "PrimeAI account"}</h2><span id="connection"></span></div>
        <button id="disconnect" class="ghost" hidden>${ru ? "Отвязать" : "Unlink"}</button>
      </section>
    </div>`;

  const notice = root.querySelector<HTMLElement>("#notice")!;
  const optionalLink = root.querySelector("details")!;
  const account = root.querySelector<HTMLElement>(".steam-account")!;
  const form = root.querySelector("form")!;
  const code = root.querySelector<HTMLInputElement>("#code")!;
  const disconnect = root.querySelector<HTMLButtonElement>("#disconnect")!;
  const connection = root.querySelector<HTMLElement>("#connection")!;
  const access = root.querySelector<HTMLElement>("#access")!;
  const slot = root.querySelector<HTMLElement>(".live-panel")!;
  const live = retainedLive ?? slot;
  if (retainedLive) slot.replaceWith(retainedLive);
  const identity = root.querySelector<HTMLElement>("#identity")!;
  const fields = [
    { id: "chat", command: "selectModel", list: "models", selected: "selectedModelId" },
    { id: "image", command: "selectImageModel", list: "imageModels", selected: "imageModelId" },
    { id: "video", command: "selectVideoModel", list: "videoModels", selected: "videoModelId" },
  ] as const;
  const pickers = fields.map(field => ({
    ...field,
    ...createSteamPicker(root.querySelector(`#${field.id}`)!.parentElement!, ru ? "Автоматически" : "Automatic",
      modelId => run(field.command, { modelId })),
  }));

  function render(state: SteamState) {
    access.hidden = !state.hasIdentity;
    identity.hidden = state.hasIdentity;
    const status = linkStatus(state);
    optionalLink.hidden = !state.hasIdentity || status !== "disconnected";
    if (optionalLink.hidden) {
      optionalLink.open = false;
      code.value = "";
    }
    if (!state.hasIdentity) {
      live.replaceChildren();
      return;
    }
    if (!live.childElementCount) mountLive(live, call, !ru);
    account.hidden = !optionalLink.hidden;
    disconnect.hidden = status !== "connected";
    connection.dataset.status = status;
    connection.textContent = status === "unknown" ? (ru ? "Статус неизвестен" : "Status unknown") :
      status === "connected" ? (ru ? "Привязан" : "Linked") : "";
    renderSteamLimits(root.querySelector("#windows")!, state.limits, ru);
    for (const picker of pickers) {
      picker.update(state[picker.list] ?? [], state[picker.selected], picker.id === "chat" ? state.automaticModelId : "");
    }
    root.querySelector<HTMLElement>("#settings")!.hidden = !pickers.some(picker => state[picker.list]?.length);
  }

  function message(text: string, failed = false) {
    notice.textContent = text;
    notice.classList.toggle("failed", failed);
  }

  function showResult(state: SteamState, method: string) {
    if (state.locale && russianLocale(state.locale) !== ru) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      mountSteam(root, state.locale, call, { state, method });
      return;
    }
    render(state);
    if (method === "astra.link" && !optionalLink.hidden) optionalLink.open = true;
    if (!state.hasIdentity) message("");
    else if (state.errorKind || state.error || state.statusKnown === false) message(steamErrorText(state.errorKind, ru), true);
    else if (method === "astra.link") {
      if (state.linked) message(ru ? "Аккаунт успешно привязан." : "Account linked.");
      else message(ru ? "Не удалось привязать аккаунт. Повторите попытку." : "Could not link the account. Try again.", true);
    } else if (method === "astra.unlink") {
      if (!state.linked) message(ru ? "Аккаунт отвязан." : "Account unlinked.");
      else message(ru ? "Не удалось отвязать аккаунт. Повторите попытку." : "Could not unlink the account. Try again.", true);
    } else if (method === "refresh") message(ru ? "Данные обновлены." : "Updated.");
    else message("");
  }

  let busy = false;
  async function run(method: string, params = {}, manualRefresh = false) {
    if (busy) return;
    busy = true;
    for (const picker of pickers) picker.close();
    const controls = root.querySelectorAll<HTMLInputElement | HTMLButtonElement>("button:not(.live-panel *), input:not(.live-panel *)");
    controls.forEach(control => { control.disabled = true; });
    message(ru ? "Загрузка…" : "Loading…");
    try {
      const state = await call(method, params);
      if (state?.distribution !== "steam" || typeof state.hasIdentity !== "boolean" || typeof state.linked !== "boolean") {
        throw new Error("Invalid state");
      }
      showResult(state, manualRefresh ? "refresh" : method);
    } catch {
      code.value = "";
      access.hidden = identity.hidden = true;
      message(steamErrorText("connection", ru), true);
    } finally {
      controls.forEach(control => { control.disabled = false; });
      busy = false;
    }
  }

  optionalLink.ontoggle = () => {
    if (!optionalLink.open) code.value = "";
  };
  code.oninput = () => {
    const cursor = formatCode(code.value.slice(0, code.selectionStart ?? code.value.length)).length;
    code.value = formatCode(code.value);
    code.setSelectionRange(cursor, cursor);
    message("");
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (code.value.length !== 9) {
      message(ru ? "Введите код в формате XXXX-XXXX." : "Enter the code in XXXX-XXXX format.", true);
      code.focus();
      return;
    }
    void run("astra.link", { code: code.value });
    code.value = "";
  };
  disconnect.onclick = () => void run("astra.unlink");
  root.querySelector<HTMLButtonElement>("#sync")!.onclick = () => void run("astra.refresh", {}, true);
  function onVisibilityChange() {
    if (document.hidden) code.value = "";
    else void run("astra.refresh");
  }
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (initial) {
    showResult(initial.state, initial.method);
    focused?.focus({ preventScroll: true });
  }
  else void run("astra.refresh");
}
