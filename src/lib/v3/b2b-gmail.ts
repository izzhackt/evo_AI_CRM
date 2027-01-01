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
export const b2bGmailText = <T>(labels: Readonly<Record<string, T>>, code: string | null | undefined): T | undefined =>
  code && Object.hasOwn(labels, code) ? labels[code] : undefined;

export function parseB2bGmailStatus(value: unknown): B2bGmailStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const state = row.state === "none" || row.state === "connected" || row.state === "reconnect" ? row.state : null;
  if (!state || typeof row.addresses !== "number") return null;
  return {
    state, errorCode: text(row.errorCode), syncedAt: text(row.syncedAt), checkedAt: text(row.checkedAt),
    loading: row.loading === true, addresses: row.addresses,
  };
}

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
  disconnected: { ok: true, text: "Ящик отключён." },
  not_revoked: { ok: false, text: "Ящик отключён, но Google не подтвердил отзыв. Уберите приложение в настройках аккаунта Google." },
  wrong_account: { ok: false, text: "Это другой ящик. Выберите evoadmissions@gmail.com." },
  missing_scope: { ok: false, text: "Google не выдал оба разрешения. Отметьте чтение и черновики." },
  no_offline: { ok: false, text: "Google не выдал постоянный доступ. Уберите приложение в настройках аккаунта Google и подключите снова." },
  denied: { ok: false, text: "Вход в Google отменён." },
  expired: { ok: false, text: "Вход устарел. Начните заново." },
  not_configured: { ok: false, text: "Ящик не настроен на сервере." },
  unavailable: { ok: false, text: "Не получилось. Попробуйте ещё раз." },
};
