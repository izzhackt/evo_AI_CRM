// «Gmail для B2B»: состояние ящика и тексты для экрана. Токенов и писем здесь нет.

/** Тот же адрес, что у адаптера и проверки в базе (тест `b2b-gmail-screen`). */
export const B2B_GMAIL_MAILBOX = "evoadmissions@gmail.com";

export type B2bGmailStatus = Readonly<{
  state: "none" | "connected" | "reconnect";
  errorCode: string | null;
  syncedAt: string | null;
  checkedAt: string | null;
  /** Первая загрузка или догрузка ещё идёт. */
  loading: boolean;
  /** Сколько адресов партнёров сейчас открывают почту. */
  addresses: number;
  /** Сколько писем загружено из ящика: их удалит «Отключить». */
  letters: number;
}>;

export type B2bGmailView = Readonly<{
  /** Ключи Google заданы на сервере. */
  configured: boolean;
  /** `null` — не удалось прочитать. */
  status: B2bGmailStatus | null;
  readOnly: boolean;
}>;

const text = (value: unknown): string | null => typeof value === "string" && value ? value : null;

/** Только свой ключ словаря: «constructor» из адреса или базы на экран не превращается. */
export function b2bGmailText<T>(labels: Readonly<Record<string, T>>, code: string | null | undefined): T | undefined {
  return code && Object.hasOwn(labels, code) ? labels[code] : undefined;
}

export function parseB2bGmailStatus(value: unknown): B2bGmailStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const state = row.state === "none" || row.state === "connected" || row.state === "reconnect" ? row.state : null;
  if (!state || typeof row.addresses !== "number" || typeof row.letters !== "number") return null;
  return {
    state, errorCode: text(row.errorCode), syncedAt: text(row.syncedAt), checkedAt: text(row.checkedAt),
    loading: row.loading === true, addresses: row.addresses, letters: row.letters,
  };
}

/** Что случится по «Отключить»: письма из ящика удаляются (база), остальное остаётся. */
export const b2bGmailDisconnectText = (letters: number): string =>
  `${letters ? `Из CRM удалятся письма, загруженные из ящика: ${letters}.` : "Писем, загруженных из ящика, в CRM нет."} Письма из архива и отправленные из CRM останутся. Синхронизация и отправка из CRM остановятся.`;

/** Почему не прошла последняя синхронизация. Коды пишет проход синхронизации. */
export const B2B_GMAIL_ERROR_LABELS: Readonly<Record<string, string>> = {
  token_revoked: "Google отозвал доступ (сменили пароль или убрали приложение). Подключите ящик заново.",
  token_unreadable: "Ключ шифрования на сервере изменился. Подключите ящик заново.",
  unauthorized: "Google не принял доступ. Повторим сами; если не пройдёт, подключите заново.",
  forbidden: "Google не даёт доступ к ящику. Подключите заново и отметьте оба разрешения.",
  api_disabled: "В проекте Google не включён Gmail API. Включите его и подождите несколько минут.",
  rate_limited: "Google просит подождать. Синхронизация продолжится сама.",
  unavailable: "Google сейчас не отвечает. Повторим сами.",
  config: "Неверные client id или secret на сервере.",
};

/** Ответ после входа в Google или отключения (`?gmail=` в адресе настроек). */
export const B2B_GMAIL_NOTICES: Readonly<Record<string, Readonly<{ ok: boolean; text: string }>>> = {
  connected: { ok: true, text: "Ящик подключён. Письма партнёров загрузятся в течение нескольких минут." },
  disconnected: { ok: true, text: "Ящик отключён, письма из Gmail удалены из CRM." },
  not_revoked: { ok: false, text: "Ящик отключён, письма из Gmail удалены, но Google не подтвердил отзыв. Уберите приложение в настройках аккаунта Google." },
  wrong_account: { ok: false, text: "Это другой ящик. Выберите evoadmissions@gmail.com." },
  missing_scope: { ok: false, text: "Google не выдал оба разрешения. Отметьте чтение и черновики." },
  no_offline: { ok: false, text: "Google не выдал постоянный доступ. Уберите приложение в настройках аккаунта Google и подключите снова." },
  denied: { ok: false, text: "Вход в Google отменён." },
  expired: { ok: false, text: "Вход устарел. Начните заново." },
  not_configured: { ok: false, text: "Ящик не настроен на сервере." },
  unavailable: { ok: false, text: "Не получилось. Попробуйте ещё раз." },
};

/** Что знает карточка партнёра об отправке из ящика (`b2b_gmail_send_options_v1`). */
export type B2bGmailSend = Readonly<{
  connected: boolean;
  /** Адреса этого партнёра, на которые можно слать. */
  addresses: readonly string[];
  defaultTo: string | null;
  /** Адреса, добавленные агентом: пока человек не подтвердит, на них не шлём. */
  unconfirmed: readonly string[];
  /** Тема, с которой письмо уйдёт; `null` — темы нет. */
  subject: string | null;
  /** Последняя попытка отправить это письмо. */
  attempt: "sending" | "sent" | "failed" | "unknown" | null;
  /** Кому уходила эта попытка. */
  attemptTo: string | null;
}>;

export function parseB2bGmailSend(value: unknown): B2bGmailSend | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const text = (item: unknown) => (typeof item === "string" && item ? item : null);
  const attempt = row.attempt;
  const list = (item: unknown) => (Array.isArray(item) ? item.filter((value): value is string => typeof value === "string") : []);
  return {
    connected: row.connected === true,
    addresses: list(row.addresses),
    defaultTo: text(row.defaultTo),
    unconfirmed: list(row.unconfirmed),
    subject: text(row.subject),
    attempt: attempt === "sending" || attempt === "sent" || attempt === "failed" || attempt === "unknown" ? attempt : null,
    attemptTo: text(row.attemptTo),
  };
}

export type B2bGmailSendResult = Readonly<{
  status: "sent" | "failed" | "unknown" | "refused" | "forbidden" | "unavailable";
  reason?: string;
  /** `false` — исход известен, но отметка в базе не сохранилась. */
  recorded?: boolean;
}>;

const SEND_UNKNOWN = "Не знаем, ушло ли письмо. Проверьте «Отправленные» в Gmail и не отправляйте повторно.";

const SEND_REFUSALS: Readonly<Record<string, string>> = {
  gmail_not_connected: "Ящик не подключён. Подключает администратор: Настройки → Интеграции.",
  not_approved: "Это письмо уже отправлено или отменено.",
  no_address: "Этот адрес не подходит: выберите адрес партнёра.",
  no_subject: "У письма нет темы: добавьте её в «Изменить».",
  changed: "Письмо изменилось. Проверьте текст и отправьте ещё раз.",
  sending: "Письмо уже отправляется.",
  unknown_outcome: "Прошлая отправка не подтверждена: проверьте «Отправленные» в Gmail.",
};

/** Отказ про неизвестный исход, о котором карточка письма уже предупреждает сама: второй раз на экране не пишем. */
export function b2bGmailRepeatsDoubt(alert: string, send: B2bGmailSend | null): boolean {
  return send?.attempt === "unknown" && (alert === SEND_UNKNOWN || alert === SEND_REFUSALS.unknown_outcome);
}

/** Что сказать после нажатия; `null` — письмо ушло и отмечено. `refusals` — общие причины отказа «Партнёров». */
export function b2bGmailSendMessage(result: B2bGmailSendResult, refusals: Readonly<Record<string, string>>): string | null {
  if (result.status === "sent") {
    return result.recorded === false ? "Письмо ушло, отметка появится после синхронизации. Не отправляйте повторно." : null;
  }
  if (result.status === "unknown") return SEND_UNKNOWN;
  if (result.status === "failed") {
    if (result.reason === "reconnect") return "Google отозвал доступ. Администратор подключает ящик заново: Настройки → Интеграции.";
    return result.reason === "rate_limited" ? "Gmail просит подождать. Попробуйте позже." : "Gmail не принял письмо: проверьте адрес и повторите.";
  }
  if (result.status === "refused") {
    return b2bGmailText(SEND_REFUSALS, result.reason) ?? b2bGmailText(refusals, result.reason) ?? "Письмо отправить нельзя.";
  }
  return result.status === "forbidden" ? "Нет прав на это действие." : "Не получилось. Повторите позже.";
}
