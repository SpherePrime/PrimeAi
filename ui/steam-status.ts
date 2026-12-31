export interface SteamStatus {
  linked: boolean;
  statusKnown?: boolean;
  errorKind?: string;
  error?: string;
}

export function russianLocale(locale?: string) {
  return !locale || /^ru(?:[-_]|$)/i.test(locale);
}

export function linkStatus(state: SteamStatus) {
  const known = state.statusKnown ?? !(state.errorKind || state.error);
  if (!known) return "unknown";
  return state.linked ? "connected" : "disconnected";
}

export function steamErrorText(kind: string | undefined, ru: boolean) {
  switch (kind) {
    case "identity": return ru ? "Войдите в Astra." : "Sign in to Astra.";
    case "code": return ru ? "Код недействителен или срок его действия истёк." : "The code is invalid or expired.";
    case "changed": return ru ? "Сеанс Astra изменился. Нажмите «Обновить»." : "Your Astra session changed. Press Refresh.";
    case "unavailable": return ru ? "Для вас эта модель недоступна." : "This model is unavailable to you.";
    case "requests": return ru ? "Лимит запросов исчерпан. Попробуйте позже." : "Request limit reached. Try again later.";
    case "usage": return ru ? "Лимит использования исчерпан. Попробуйте позже." : "Usage limit reached. Try again later.";
    case "retry": return ru ? "Слишком много попыток. Попробуйте позже." : "Too many attempts. Try again later.";
    default: return ru ? "Нет связи с PrimeAI. Нажмите «Обновить»." : "Cannot reach PrimeAI. Press Refresh to retry.";
  }
}
