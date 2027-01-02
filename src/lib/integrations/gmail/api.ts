// Вызовы Gmail API, которые нужны синхронизации и отправке. Метода «отправить черновик» и любых изменений ящика нет:
// читаем и отправляем письмо, которое одобрил человек.
import type { GmailConfig } from "./config.ts";
import { GmailError } from "./errors.ts";
import { gmailJson } from "./http.ts";

export type GmailPart = Readonly<{
  mimeType?: string;
  filename?: string;
  headers?: readonly Readonly<{ name: string; value: string }>[];
  body?: Readonly<{ data?: string; attachmentId?: string; size?: number }>;
  parts?: readonly GmailPart[];
}>;

export type GmailMessage = Readonly<{
  id: string;
  threadId: string;
  labelIds?: readonly string[];
  internalDate?: string;
  payload?: GmailPart;
}>;

export type GmailRef = Readonly<{ id: string; threadId: string; labelIds: readonly string[] }>;

const refs = (value: unknown): GmailRef[] => (Array.isArray(value) ? value : []).flatMap((item) => {
  const { id, threadId, labelIds } = (item ?? {}) as { id?: unknown; threadId?: unknown; labelIds?: unknown };
  return typeof id === "string" && typeof threadId === "string"
    ? [{ id, threadId, labelIds: Array.isArray(labelIds) ? labelIds.map(String) : [] }] : [];
});

const nextPage = (body: Record<string, unknown>) =>
  typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : null;

export function createGmailApi(config: GmailConfig, accessToken: string, fetchImpl: typeof fetch = fetch) {
  const headers = { authorization: `Bearer ${accessToken}` };
  const get = (path: string, query: [string, string][] = []) => {
    const search = new URLSearchParams(query).toString();
    return gmailJson(fetchImpl, `${config.endpoints.apiUrl}${path}${search ? `?${search}` : ""}`, { method: "GET", headers });
  };
  return Object.freeze({
    async profile(): Promise<Readonly<{ emailAddress: string; historyId: string }>> {
      const body = await get("/profile");
      if (typeof body.emailAddress !== "string" || typeof body.historyId !== "string") throw new GmailError("unavailable");
      return { emailAddress: body.emailAddress, historyId: body.historyId };
    },

    /** Письма по поисковому запросу Gmail; спам и корзину Gmail сам не отдаёт. */
    async search(q: string, pageToken: string | null): Promise<Readonly<{ messages: GmailRef[]; nextPageToken: string | null }>> {
      const body = await get("/messages", [["q", q], ["maxResults", "50"], ...(pageToken ? [["pageToken", pageToken] as [string, string]] : [])]);
      return { messages: refs(body.messages), nextPageToken: nextPage(body) };
    },

    /** Что добавилось после `historyId`, записями по порядку. 404 от Gmail — история устарела. */
    async history(historyId: string, pageToken: string | null): Promise<Readonly<{
      records: readonly Readonly<{ id: string; added: readonly GmailRef[] }>[];
      historyId: string | null; nextPageToken: string | null;
    }>> {
      try {
        const body = await get("/history", [["startHistoryId", historyId], ["historyTypes", "messageAdded"],
          ["maxResults", "100"], ...(pageToken ? [["pageToken", pageToken] as [string, string]] : [])]);
        const records = (Array.isArray(body.history) ? body.history : []).map((entry) => {
          const { id, messagesAdded } = entry as { id?: unknown; messagesAdded?: unknown };
          return {
            id: String(id),
            added: refs((Array.isArray(messagesAdded) ? messagesAdded : []).map((item) => (item as { message?: unknown }).message)),
          };
        });
        return { records, historyId: typeof body.historyId === "string" ? body.historyId : null, nextPageToken: nextPage(body) };
      } catch (error) {
        if (error instanceof GmailError && error.code === "not_found") throw new GmailError("history_expired", 404);
        throw error;
      }
    },

    /** Только нужные заголовки, без тела: по ним решается, партнёрское ли письмо. */
    async headers(id: string): Promise<GmailMessage> {
      return await get(`/messages/${encodeURIComponent(id)}`, [["format", "metadata"],
        ...["From", "To", "Cc", "Bcc"].map((name) => ["metadataHeaders", name] as [string, string])]) as unknown as GmailMessage;
    },

    async message(id: string): Promise<GmailMessage> {
      return await get(`/messages/${encodeURIComponent(id)}`, [["format", "full"]]) as unknown as GmailMessage;
    },

    /** Большая текстовая часть приходит отдельно. Вложения-файлы не скачиваются. */
    async partData(messageId: string, attachmentId: string): Promise<string> {
      const body = await get(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
      return typeof body.data === "string" ? body.data : "";
    },

    async send(raw: string, threadId: string | null): Promise<Readonly<{ id: string; threadId: string }>> {
      const body = await gmailJson(fetchImpl, `${config.endpoints.apiUrl}/messages/send`, {
        method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }), timeoutMs: 30_000,
      });
      if (typeof body.id !== "string" || typeof body.threadId !== "string") throw new GmailError("unavailable");
      return { id: body.id, threadId: body.threadId };
    },
  });
}

export type GmailApi = ReturnType<typeof createGmailApi>;
