import "server-only";

/**
 * «Отправить» из карточки партнёра (план §6.2.3): человек нажал — база ещё раз проверяет получателя, «не писать», правила
 * писем и что текст тот, что был на экране, и только потом письмо уходит в Gmail. Сами не повторяем: если ответа нет,
 * исход «неизвестно», и его проверяет человек (или синхронизация находит письмо в «Отправленных»).
 */
import { createGmailApi } from "../integrations/gmail/api.ts";
import { GmailError } from "../integrations/gmail/errors.ts";
import { gmailRawMessage } from "../integrations/gmail/mime.ts";
import { refreshGmailAccessToken } from "../integrations/gmail/oauth.ts";
import { gmailTokenContext, openGmailToken } from "../integrations/gmail/token.ts";
import { parseB2bGmailSend, type B2bGmailSend, type B2bGmailSendResult } from "../v3/b2b-gmail.ts";
import { gmailServerConfig, serviceRpc, userRpc } from "./b2b-gmail.ts";

/** Что нужно карточке, чтобы предложить отправку: подключён ли ящик, кому можно и с какой темой уйдёт письмо. */
export async function readB2bGmailSend(organizationId: string, partnerId: string): Promise<B2bGmailSend | null> {
  if (!gmailServerConfig()) return null;
  try {
    const { data, error } = await userRpc("b2b_gmail_send_options_v1", {
      p_organization_id: organizationId, p_partner_id: partnerId,
    });
    return error ? null : parseB2bGmailSend(data);
  } catch {
    return null;
  }
}

type Letter = Readonly<{ messageId: string; to: string; subject: string; body: string }>;
type Begun = Readonly<{
  status: "ok" | "refused"; reason?: string; attempt: string; to: string; subject: string; body: string; from: string;
  threadId: string | null; inReplyTo: string | null;
}>;

export async function sendB2bGmailLetter(organizationId: string, letter: Letter): Promise<B2bGmailSendResult> {
  const settings = gmailServerConfig();
  if (!settings) return { status: "unavailable" };
  // Кому можно отправлять, решает база (те, кто отвечает партнёрам): без права к Google не идём.
  const allowed = await userRpc("b2b_gmail_may_send_v1", { p_organization_id: organizationId })
    .catch(() => ({ data: null, error: { code: "network" } }));
  if (allowed.error) return { status: allowed.error.code === "42501" ? "forbidden" : "unavailable" };
  // Доступ к ящику берём до записи в базе: если его нет, черновик остаётся черновиком.
  let accessToken: string;
  try {
    const stored = await serviceRpc("b2b_gmail_token_v1", { p_organization_id: organizationId });
    const row = stored.data as { status?: string; tokenCiphertext?: string } | null;
    if (stored.error) return { status: "unavailable" };
    if (row?.status !== "ok" || !row.tokenCiphertext) return { status: "refused", reason: "gmail_not_connected" };
    const refreshToken = openGmailToken(settings.tokenKey, row.tokenCiphertext, gmailTokenContext(organizationId));
    accessToken = await refreshGmailAccessToken(settings, refreshToken);
  } catch (error) {
    const gone = error instanceof GmailError ? error.code === "revoked" : (error as Error).message === "gmail_token_unreadable";
    return { status: gone ? "failed" : "unavailable", reason: gone ? "reconnect" : undefined };
  }

  // Всё, что упало до отправки, — «не получилось»: письмо точно не ушло.
  const begin = await userRpc("b2b_gmail_send_begin_v1", {
    p_organization_id: organizationId, p_message_id: letter.messageId, p_to: letter.to,
    p_seen_subject: letter.subject, p_seen_body: letter.body,
  }).catch(() => ({ data: null, error: { code: "network" } }));
  if (begin.error) return { status: begin.error.code === "42501" ? "forbidden" : "unavailable" };
  const ready = begin.data as Begun;
  if (ready.status !== "ok") return { status: "refused", reason: ready.reason };

  let outcome: "sent" | "failed" | "unknown" = "failed";
  let reason: string | undefined;
  let sent: Readonly<{ id: string; threadId: string }> | null = null;
  try {
    const raw = gmailRawMessage({
      from: ready.from, to: ready.to, subject: ready.subject, body: ready.body, inReplyTo: ready.inReplyTo,
      attempt: ready.attempt,
    });
    const api = createGmailApi(settings, accessToken);
    try {
      sent = await api.send(raw, ready.threadId).catch((error: unknown) => {
        // Ветки в ящике уже нет (404 — письмо не принято): то же письмо без неё.
        if (ready.threadId && error instanceof GmailError && error.code === "not_found") return api.send(raw, null);
        throw error;
      });
      outcome = "sent";
    } catch (error) {
      // Отказ Gmail — письмо не ушло. Нет ответа или сбой у Google — не знаем.
      outcome = error instanceof GmailError && error.code !== "unavailable" ? "failed" : "unknown";
      reason = error instanceof GmailError && error.code === "rate_limited" ? "rate_limited" : undefined;
    }
  } catch { /* письмо не собралось: ничего не отправляли */ }

  const finish = await userRpc("b2b_gmail_send_finish_v1", {
    p_organization_id: organizationId, p_message_id: letter.messageId, p_attempt: ready.attempt, p_outcome: outcome,
    p_gmail_id: sent?.id ?? null, p_thread_id: sent?.threadId ?? null,
  }).catch(() => ({ data: null, error: { code: "network" } }));
  // Отметка не сохранилась: ушедшее письмо найдёт синхронизация по метке попытки.
  if (finish.error) return { status: outcome, reason, recorded: false };
  return { status: outcome, reason };
}
