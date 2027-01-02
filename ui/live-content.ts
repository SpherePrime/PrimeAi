export function liveContent(en: boolean) {
  const t = (english: string, russian: string) => en ? english : russian;
  const labels = {
    idle: t("Off", "Выключено"), running: t("Sharing", "Идёт показ"),
    paused: t("Paused", "Пауза"), error: t("Error", "Ошибка"),
    loading: t("Connecting…", "Подключение…"), unknown: t("Status unknown", "Статус неизвестен"),
  };
  const errors: Record<string, string> = {
    live_limit: t("Live token limit reached.", "Лимит токенов Live исчерпан."),
    live_disabled: t("Live is not included in this plan.", "Live недоступен на этом тарифе."),
    live_busy: t("Live is busy. Try again shortly.", "Live занят. Повторите попытку чуть позже."),
    live_unavailable: t("Live is unavailable right now.", "Live сейчас недоступен."),
    invalid_frame: t("The screen image was rejected.", "Снимок экрана отклонён."),
    native_error: t("The Windows screen helper failed.", "Ошибка модуля захвата экрана Windows."),
    identity: t("Sign in to Astra.", "Войдите в Astra."),
    invalid_instruction: t("Enter a task (1–2,000 characters).", "Введите задачу (от 1 до 2000 символов)."),
    bridge: t("Cannot read Live status. Retrying…", "Не удалось получить состояние Live. Повторяем запрос…"),
    invalid_status: t("Invalid Live response.", "Некорректный ответ Live."),
  };
  function error(code: unknown) {
    const key = code instanceof Error ? code.message : code;
    if (typeof key === "string" && Object.hasOwn(errors, key)) return errors[key];
    return t("Live request failed. Check the session status before retrying.", "Ошибка запроса Live. Перед повтором проверьте состояние сеанса.");
  }
  const option = (name: string, label: string) => `
    <label class="live-option"><input id="live-${name}" type="checkbox" role="switch"><span>${label}</span></label>`;
  const button = (name: string, text: string, primary = false) =>
    `<button id="live-${name}" type="button" class="${primary ? "primary" : "ghost"}" disabled>${text}</button>`;
  const markup = `
    <header class="live-row">
      <h2 id="live-title"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="3"/><path d="M8 21h8m-4-4v4M5 10h3l2-4 3 8 2-4h4"/></svg>PrimeAI Live</h2>
      <span id="live-status" role="status">${labels.loading}</span>
      <span id="live-stats"></span>
    </header>
    <fieldset class="live-grid" disabled>
      <div class="live-task">
        <label for="live-instruction">${t("Task", "Задача")}</label>
        <textarea id="live-instruction" rows="3" maxlength="2000" spellcheck="false" autocomplete="off" placeholder="${t("Guide me through the steps on screen…", "Подсказывай, что делать на экране…")}"></textarea>
        <label class="live-source">${t("Share", "Показывать")}<select id="live-source"><option value="primary">${t("Primary display", "Основной экран")}</option><option value="active">${t("Active window", "Активное окно")}</option></select></label>
        <span id="live-switch" hidden>${t("Switch to the target window within 3 seconds of starting.", "В течение 3 секунд после запуска переключитесь на нужное окно.")}</span>
      </div>
      <div class="live-options">
        ${option("voice", t("Read replies aloud", "Озвучивать ответы"))}
        ${option("draw", t("Draw on screen", "Рисовать на экране"))}
        ${option("actions", t("Allow mouse control", "Разрешить управление мышью"))}
        <span>${t("Scrolling is automatic. Each click requires your approval.", "Прокрутка автоматическая. Каждый клик требует подтверждения.")}</span>
        <span id="live-keys" hidden>${t("In the target window: Ctrl+Alt+Enter to allow, Ctrl+Alt+Backspace to deny.", "В нужном окне: Ctrl+Alt+Enter — разрешить, Ctrl+Alt+Backspace — отклонить.")}</span>
      </div>
    </fieldset>
    <div id="live-quotas"></div>
    <div class="live-privacy">${t("Starting sends screenshots and your task to PrimeAI, not audio. Hide private data first.", "При запуске PrimeAI получает снимки экрана и задачу, но не звук. Скройте личные данные.")} <b>${t("Emergency stop", "Экстренная остановка")}: Ctrl+Alt+Esc</b></div>
    <div id="live-arm-row" hidden>
      ${option("arm", t("Let Astra start Live this session", "Разрешить Astra запускать Live в этом сеансе"))}
      <span>${t("Astra can share this source without asking again and annotate it if drawing is on. No mouse control. Turn off to change settings.", "Astra сможет показывать выбранный источник без повторного запроса и делать пометки, если включено рисование. Без управления мышью. Для изменения настроек отключите разрешение.")}</span>
    </div>
    <div id="live-error" role="alert"></div>
    <div id="live-confirm" hidden>
      <strong>${t("Allow this click?", "Разрешить этот клик?")}</strong>
      <span id="live-click" dir="auto"></span>
      <div class="live-row">${button("deny", t("Deny", "Отклонить"))}${button("allow", t("Allow once", "Разрешить один раз"))}<span id="live-countdown"></span></div>
    </div>
    <div class="live-row live-controls">
      ${button("start", t("Start sharing", "Начать показ"), true)}
      ${button("stop", t("Stop", "Остановить"))}
      ${button("pause", t("Pause", "Пауза"))}
      ${button("resume", t("Resume", "Продолжить"), true)}
      ${button("update", t("Apply changes", "Применить изменения"), true)}
    </div>`;
  return { t, labels, error, markup };
}
