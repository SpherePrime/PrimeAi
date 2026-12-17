type Direction = "to_desktop" | "to_plugin";

function formatTransferError(failure: unknown): string {
  const raw = failure instanceof Error ? failure.message : String(failure ?? "");
  const cleaned = raw.replace(/^(?:Plugin tool error|Error):\s*/i, "").trim();
  return cleaned || "Не удалось перевести лимиты";
}

export function mountLimitTransfer(transfer: (direction: Direction) => Promise<void>) {
  const modal = document.querySelector<HTMLElement>("#transfer-confirmation")!;
  const card = modal.querySelector<HTMLElement>(".pv-modal-card")!;
  const route = modal.querySelector<HTMLElement>("#transfer-route")!;
  const error = modal.querySelector<HTMLElement>("#transfer-error")!;
  const errorText = modal.querySelector<HTMLElement>("#transfer-error-text")!;
  const close = modal.querySelector<HTMLButtonElement>("#transfer-close")!;
  const cancel = modal.querySelector<HTMLButtonElement>("#transfer-cancel")!;
  const submit = modal.querySelector<HTMLButtonElement>("#transfer-submit")!;
  const outbound = document.querySelector<HTMLButtonElement>("#to-desktop")!;
  const inbound = document.querySelector<HTMLButtonElement>("#to-plugin")!;
  let direction: Direction;

  function choose(value: Direction) {
    if (!modal.hidden) return;
    direction = value;
    const plugin = route.querySelector("#transfer-plugin")!;
    const desktop = route.querySelector("#transfer-desktop")!;
    route.prepend(value === "to_desktop" ? plugin : desktop);
    route.append(value === "to_desktop" ? desktop : plugin);
    error.hidden = true;
    modal.hidden = false;
    card.scrollTop = 0;
    cancel.focus({ preventScroll: true });
  }

  function dismiss() {
    if (submit.disabled) return;
    modal.hidden = true;
    (direction === "to_desktop" ? outbound : inbound).focus({ preventScroll: true });
  }

  outbound.onclick = () => choose("to_desktop");
  inbound.onclick = () => choose("to_plugin");
  modal.querySelector<HTMLElement>("#transfer-scrim")!.onclick = dismiss;
  close.onclick = cancel.onclick = dismiss;
  modal.onkeydown = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      dismiss();
    }
    if (event.key !== "Tab") return;
    if (submit.disabled) event.preventDefault();
    else if (event.shiftKey && document.activeElement === close) {
      event.preventDefault();
      submit.focus();
    } else if (!event.shiftKey && document.activeElement === submit) {
      event.preventDefault();
      close.focus();
    }
  };
  submit.onclick = async () => {
    if (submit.disabled || modal.hidden) return;
    error.hidden = true;
    card.focus({ preventScroll: true });
    submit.disabled = cancel.disabled = close.disabled = true;
    submit.textContent = "Переводим…";
    try {
      await transfer(direction);
    } catch (failure) {
      error.hidden = false;
      errorText.textContent = formatTransferError(failure);
    } finally {
      submit.disabled = cancel.disabled = close.disabled = false;
      submit.textContent = "Перевести 50%";
    }
    if (error.hidden) dismiss();
    else cancel.focus();
  };
}
