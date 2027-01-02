import { icon } from "./live-icons";

export function liveContent(en: boolean) {
  const t = (english: string, russian: string) => en ? english : russian;
  const labels = {
    idle: t("Off", "Выключено"), running: t("Sharing", "Идёт показ"),
    paused: t("Paused", "Пауза"), error: t("Stopped", "Остановлено"),
    loading: t("Connecting…", "Подключение…"), unknown: t("Status unknown", "Статус неизвестен"),
  };
  const errors: Record<string, string> = {
    live_limit: t("Live token limit reached.", "Лимит токенов Live исчерпан."),
    live_disabled: t("This plan does not include Live.", "Live недоступен на этом тарифе."),
    live_busy: t("Live is busy. Try again shortly.", "Live занят. Повторите попытку чуть позже."),
    live_unavailable: t("Live is temporarily unavailable.", "Live временно недоступен."),
    invalid_frame: t("Could not process the screenshot.", "Не удалось обработать снимок экрана."),
    native_error: t("Could not capture the screen in Windows.", "Не удалось получить снимок экрана в Windows."),
    identity: t("Sign in to Astra.", "Войдите в Astra."),
    invalid_instruction: t("Enter a task (1–2,000 characters).", "Введите задачу (от 1 до 2000 символов)."),
    bridge: t("Lost connection to Live.", "Нет связи с Live."),
    invalid_status: t("Invalid Live response.", "Некорректный ответ Live."),
    quotas: t("Could not load Live limits.", "Не удалось загрузить лимиты Live."),
  };
  function error(code: unknown) {
    const key = code instanceof Error ? code.message : code;
    if (typeof key === "string" && Object.hasOwn(errors, key)) return errors[key];
    return t("Live request failed. Check the session status before retrying.", "Ошибка запроса Live. Перед повтором проверьте состояние сеанса.");
  }
  const copy: Record<string, string> = {
    intro: t("Show Astra your screen for step-by-step help.", "Покажите экран, и Astra подскажет, что делать дальше."),
    task: t("What would you like help with?", "С чем помочь?"),
    placeholder: t("For example, show me where to turn on subtitles and change their size.", "Например, покажи, где включить субтитры и как изменить их размер."),
    source: t("Share", "Что показать"), primary: t("Screen", "Экран"), active: t("Window", "Окно"),
    entire: t("Your entire primary display will be visible.", "Будет виден весь основной экран."),
    switch: t("Switch to the target window within 3 seconds of starting.", "После запуска за 3 секунды перейдите в нужное окно."),
    settings: t("How Astra can help", "Возможности Astra"),
    voice: t("Voice replies", "Голосовые ответы"), voiceHint: t("Read suggestions aloud", "Озвучивать подсказки"),
    draw: t("On-screen hints", "Подсказки на экране"), drawHint: t("Point out buttons and highlight areas", "Выделять области и указывать на кнопки"),
    actions: t("Mouse control", "Управление мышью"), actionsHint: t("Automatic scrolling. Approve each click.", "Автопрокрутка. Каждый клик — с вашего согласия."),
    listen: t("Only while Astra is listening: after the question, say “Confirm click” to click or “Cancel” to decline.", "Только пока Astra слушает: после вопроса скажите «Подтверждаю клик» для нажатия или «Отмена» для отказа."),
    shortcuts: t("In the target window: Ctrl+Alt+Enter to allow, Ctrl+Alt+Backspace to deny.", "В нужном окне: Ctrl+Alt+Enter — разрешить, Ctrl+Alt+Backspace — отклонить."),
    arm: t("Let Astra start Live", "Запуск по команде Astra"),
    armHint: t("This session only, without asking again. No mouse control.", "До конца сеанса без повторного запроса. Без управления мышью."),
    armed: t("Astra can share this source and annotate it if hints are on. Turn off to change settings.", "Astra может показывать этот источник и делать пометки, если включены подсказки. Отключите разрешение, чтобы изменить настройки."),
    privacy: t("PrimeAI receives screenshots and your task, not audio. Hide private data before sharing.", "PrimeAI получит снимки экрана и задачу, без звука. Скройте личные данные до запуска."),
    emergency: t("Emergency stop", "Экстренная остановка"),
    start: t("Start Live", "Запустить Live"), stop: t("Stop", "Остановить"), pause: t("Pause", "Пауза"), resume: t("Resume", "Продолжить"),
    update: t("Apply changes", "Применить изменения"), retry: t("Retry", "Повторить"),
    confirm: t("Allow this click?", "Разрешить этот клик?"), deny: t("Deny", "Отклонить"), allow: t("Allow once", "Разрешить один раз"),
  };
  return { t, labels, error, copy };
}

const text = (key: string) => `<span data-live-copy="${key}"></span>`;
const option = (name: "voice" | "draw" | "actions" | "arm") => `
  <label class="live-option" id="live-${name}-row">
    ${icon(name)}<span><strong>${text(name)}</strong><small>${text(name + "Hint")}</small></span>
    <input id="live-${name}" type="checkbox" role="switch">
  </label>`;
const button = (name: "retry" | "allow" | "deny" | "start" | "stop" | "pause" | "resume" | "update", primary = false) =>
  `<button id="live-${name}" type="button" class="${primary ? "primary" : "ghost"}" disabled>${icon(name === "resume" ? "start" : name === "update" ? "allow" : name)}${text(name)}</button>`;

export const liveMarkup = `
  <header class="live-row live-head">
    <span class="live-symbol">${icon("live")}</span>
    <div><h2 id="live-title">PrimeAI <em>Live</em></h2>${text("intro")}</div>
    <span id="live-status" role="status"></span>
  </header>
  <div id="live-stats"></div>
  <div class="live-layout">
    <fieldset class="live-task" disabled>
      <label for="live-instruction">${text("task")}</label>
      <div class="live-editor">
        <textarea id="live-instruction" rows="4" maxlength="2000" autocomplete="off" spellcheck="false"></textarea>
        <span id="live-length"></span>
      </div>
      <span id="live-source-label">${text("source")}</span>
      <div id="live-source" role="radiogroup" aria-labelledby="live-source-label">
        <label><input type="radio" name="live-source" id="live-primary" checked>${icon("primary")}${text("primary")}</label>
        <label><input type="radio" name="live-source" id="live-active">${icon("active")}${text("active")}</label>
      </div>
      <small id="live-entire">${text("entire")}</small>
      <small id="live-switch" hidden>${text("switch")}</small>
    </fieldset>
    <div class="live-settings">
      <strong>${text("settings")}</strong>
      <div class="live-options">
        ${option("voice")}${option("draw")}${option("actions")}${option("arm")}
      </div>
      <small id="live-listen" hidden>${text("listen")}</small>
      <small id="live-keys" hidden>${text("shortcuts")}</small>
      <small id="live-armed" hidden>${text("armed")}</small>
    </div>
  </div>
  <div id="live-quotas" hidden></div>
  <div id="live-notice" class="live-row" hidden>${icon("warning")}<span id="live-error" role="alert"></span>${button("retry")}</div>
  <div id="live-confirm" hidden>
    <strong>${text("confirm")}</strong><span id="live-click" dir="auto"></span>
    <div class="live-row">${button("deny")}${button("allow")}<span id="live-countdown"></span></div>
  </div>
  <footer class="live-row live-footer">
    <div class="live-privacy">${icon("shield")}<div>${text("privacy")}<div>${text("emergency")} <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Esc</kbd></div></div></div>
    <div class="live-row live-controls">
      ${button("start", true)}${button("stop")}${button("pause")}${button("resume", true)}${button("update", true)}
    </div>
  </footer>`;
