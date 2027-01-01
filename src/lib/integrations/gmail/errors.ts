// Ошибка Gmail без содержимого: только вид и, если Google назвал, короткая причина. Тела ответов, токены и письма сюда
// не попадают.

export type GmailErrorCode =
  /** Ключ доступа больше не действует: нужно подключить ящик заново. */
  | "revoked"
  /** Доступ не принят (401): токен доступа устарел. */
  | "unauthorized"
  | "forbidden"
  | "not_found"
  /** История изменений устарела: нужна полная загрузка. */
  | "history_expired"
  | "rate_limited"
  /** Неверные настройки приложения в Google (client id или secret). */
  | "config"
  | "bad_request"
  /** Сеть, тайм-аут или сбой Google. */
  | "unavailable";

export class GmailError extends Error {
  readonly code: GmailErrorCode;
  readonly status: number | null;
  readonly reason: string | null;

  constructor(code: GmailErrorCode, status: number | null = null, reason: string | null = null) {
    super(`gmail_${code}${status ? `_${status}` : ""}${reason ? `_${reason}` : ""}`);
    this.name = "GmailError";
    this.code = code;
    this.status = status;
    this.reason = reason;
  }
}

const word = (value: unknown): string | null =>
  typeof value === "string" && /^[A-Za-z_]{1,60}$/u.test(value) ? value : null;

/** Причина из тела ошибки Google: `error.errors[0].reason`, `error.status` или `error` строкой (OAuth). */
export function gmailReason(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error === "string") return word(error);
  if (typeof error !== "object" || error === null) return null;
  const { errors, status } = error as { errors?: { reason?: unknown }[]; status?: unknown };
  return word(errors?.[0]?.reason) ?? word(status);
}

export function gmailErrorFor(status: number, reason: string | null): GmailError {
  const limited = status === 429 || (status === 403 && /ratelimit|quota|RESOURCE_EXHAUSTED/iu.test(reason ?? ""));
  const code: GmailErrorCode = limited ? "rate_limited"
    : status === 401 ? "unauthorized"
      : status === 403 ? "forbidden"
        : status === 404 ? "not_found"
          : status >= 500 || status === 408 ? "unavailable"
            : "bad_request";
  return new GmailError(code, status, reason);
}
