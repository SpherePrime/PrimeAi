export type UiAppKind = "desktop" | "cli";

export interface UiAppInstallState {
  active: boolean;
  app: UiAppKind | null;
  step: "idle" | "fetching" | "downloading" | "installing" | "launched" | "done" | "error";
  version: string;
  assetName: string;
  progressPercent: number;
  downloadedBytes: number;
  totalBytes: number;
  detail: string;
  errorMessage: string;
  commandText: string;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 МБ";
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function createSuccessCheck(): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.className = "pv-check-mark";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m5 13 4 4L19 7");
  svg.append(path);
  wrap.append(svg);
  return wrap;
}

export function createInstallController(options: {
  modalEl: HTMLElement;
  titleEl: HTMLElement;
  versionEl: HTMLElement;
  bodyEl: HTMLElement;
  closeBtn: HTMLButtonElement;
  callBackend: <T>(method: string, params?: Record<string, unknown>) => Promise<T>;
}) {
  const { modalEl, titleEl, versionEl, bodyEl, closeBtn, callBackend } = options;
  let pollTimer: number | null = null;
  let lastApp: UiAppKind = "desktop";

  function stopPoll(): void {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function close(): void {
    stopPoll();
    modalEl.hidden = true;
    void callBackend("installReset").catch(() => {});
  }

  function render(state: UiAppInstallState): void {
    const appKind = state.app ?? lastApp;
    const appTitle = appKind === "cli" ? "Prime CLI" : "Prime Desktop";
    titleEl.textContent = `Установка ${appTitle}`;
    if (state.version) {
      versionEl.textContent = `v${state.version}`;
      versionEl.hidden = false;
    } else {
      versionEl.hidden = true;
    }

    bodyEl.replaceChildren();

    if (state.step === "fetching" || state.step === "downloading" || state.step === "installing") {
      const wrap = document.createElement("div");
      wrap.className = "pv-install-progress-wrap";

      const stage = document.createElement("div");
      stage.className = "pv-install-stage";

      const statusRow = document.createElement("div");
      statusRow.className = "pv-install-status-row";

      const statusLeft = document.createElement("div");
      statusLeft.className = "pv-install-status-left";
      const dot = document.createElement("span");
      dot.className = "pv-wait-dot";
      dot.setAttribute("aria-hidden", "true");
      const statusText = document.createElement("span");
      statusText.className = "pv-install-status-text";
      statusText.textContent = state.step === "fetching"
        ? "Получаем последний релиз…"
        : state.step === "downloading"
          ? "Скачиваем установщик…"
          : "Выполняем установку в терминале…";
      statusLeft.append(dot, statusText);
      statusRow.append(statusLeft);

      if (state.step === "downloading" && state.totalBytes > 0) {
        const pct = document.createElement("span");
        pct.className = "pv-install-pct";
        pct.textContent = `${Math.max(0, Math.min(100, state.progressPercent))}%`;
        statusRow.append(pct);
      }

      const track = document.createElement("div");
      track.className = "pv-install-track";
      const fill = document.createElement("div");
      fill.className = state.step === "downloading" && state.totalBytes > 0
        ? "pv-install-fill"
        : "pv-install-fill is-indeterminate";
      if (state.step === "downloading" && state.totalBytes > 0) {
        fill.style.width = `${Math.max(4, Math.min(100, state.progressPercent))}%`;
      }
      track.append(fill);

      stage.append(statusRow, track);

      if (state.step === "downloading" && (state.assetName || state.totalBytes > 0)) {
        const meta = document.createElement("div");
        meta.className = "pv-install-meta";
        const fileSpan = document.createElement("span");
        fileSpan.className = "pv-install-filename";
        fileSpan.textContent = state.assetName || "Установщик";
        const sizeSpan = document.createElement("span");
        sizeSpan.className = "pv-install-size";
        sizeSpan.textContent = state.totalBytes > 0
          ? `${formatMegabytes(state.downloadedBytes)} / ${formatMegabytes(state.totalBytes)}`
          : formatMegabytes(state.downloadedBytes);
        meta.append(fileSpan, sizeSpan);
        stage.append(meta);
      } else if (state.detail) {
        const line = document.createElement("div");
        line.className = "pv-install-detail-line";
        line.textContent = state.detail;
        stage.append(line);
      }

      wrap.append(stage);

      if (state.commandText) {
        const cmdBox = document.createElement("div");
        cmdBox.className = "pv-install-cmd";
        const cmdLabel = document.createElement("span");
        cmdLabel.textContent = "Команда установки";
        const cmdCode = document.createElement("code");
        cmdCode.textContent = state.commandText;
        cmdBox.append(cmdLabel, cmdCode);
        wrap.append(cmdBox);
      }

      bodyEl.append(wrap);
      return;
    }

    if (state.step === "launched" || state.step === "done") {
      stopPoll();
      const box = document.createElement("div");
      box.className = "pv-install-done";

      const check = createSuccessCheck();

      const h3 = document.createElement("h3");
      h3.textContent = state.step === "launched" ? "Установщик открыт" : "Prime CLI готов к работе";

      const hint = document.createElement("p");
      hint.className = "pv-install-done-hint";
      hint.textContent = state.step === "launched"
        ? "Пройдите мастер установки в открывшемся окне — затем войдите в аккаунт."
        : "Откройте новый терминал и введите команду ниже.";

      const summary = document.createElement("div");
      summary.className = "pv-install-summary";

      const addRow = (label: string, value: string, kind: "mono" | "ok" | "text" = "text") => {
        const row = document.createElement("div");
        row.className = "pv-install-summary-row";
        const span = document.createElement("span");
        span.textContent = label;
        const b = document.createElement("b");
        b.textContent = value;
        if (kind === "mono") b.className = "is-mono";
        if (kind === "ok") b.className = "is-ok";
        row.append(span, b);
        summary.append(row);
      };

      if (state.step === "launched") {
        addRow("Файл", state.assetName || "PrimeDesktop-Setup.exe", "mono");
        addRow("Статус", "Запущен", "ok");
      } else {
        addRow("Команда запуска", "prime", "mono");
        addRow("Статус", "Установлен", "ok");
      }

      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "pv-btn-primary";
      doneBtn.textContent = "Готово";
      doneBtn.addEventListener("click", close);

      box.append(check, h3, hint, summary, doneBtn);
      bodyEl.append(box);
      return;
    }

    if (state.step === "error") {
      stopPoll();
      const errWrap = document.createElement("div");
      errWrap.className = "pv-install-error-wrap";

      const p = document.createElement("p");
      p.className = "pv-sub";
      p.textContent = state.errorMessage || "Не удалось выполнить установку.";

      const actions = document.createElement("div");
      actions.className = "pv-install-actions";

      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "pv-btn-primary";
      retryBtn.textContent = "Повторить";
      retryBtn.addEventListener("click", () => { void start(appKind); });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "pv-btn-secondary";
      cancelBtn.textContent = "Закрыть";
      cancelBtn.addEventListener("click", close);

      actions.append(retryBtn, cancelBtn);
      errWrap.append(p, actions);
      bodyEl.append(errWrap);
    }
  }

  async function pollOnce(): Promise<void> {
    try {
      const state = await callBackend<UiAppInstallState>("installState");
      if (!modalEl.hidden) {
        render(state);
      }
      if (!state.active) {
        stopPoll();
      }
    } catch {
      stopPoll();
    }
  }

  async function start(app: UiAppKind): Promise<void> {
    lastApp = app;
    stopPoll();
    modalEl.hidden = false;
    try {
      const state = await callBackend<UiAppInstallState>("installApp", { app });
      render(state);
      if (state.active) {
        pollTimer = window.setInterval(() => { void pollOnce(); }, 400);
      }
    } catch (failure) {
      render({
        active: false,
        app,
        step: "error",
        version: "",
        assetName: "",
        progressPercent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        detail: "",
        errorMessage: failure instanceof Error ? failure.message : "Не удалось запустить установку",
        commandText: "",
      });
    }
  }

  closeBtn.addEventListener("click", close);
  modalEl.querySelector(".pv-modal-scrim")?.addEventListener("click", close);

  return {
    start,
    close,
  };
}
