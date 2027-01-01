// Поддельный Google для проверок Gmail-подключения: вход, токены и нужные методы Gmail API на локальном порту.
// Все адреса и письма выдуманы; настоящий Google не вызывается.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const json = (response, status, body) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};
const b64 = (text) => Buffer.from(text).toString("base64url");

/** Письмо в виде ресурса Gmail API (format=full). */
export function fakeMessage({ id, threadId = id, at, labelIds = ["INBOX"], headers = {}, text, html, files = [] }) {
  const parts = [];
  if (text !== undefined) parts.push({ mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { data: b64(text) } });
  if (html !== undefined) parts.push({ mimeType: "text/html", headers: [{ name: "Content-Type", value: "text/html; charset=UTF-8" }], body: { data: b64(html) } });
  for (const name of files) parts.push({ mimeType: "application/pdf", filename: name, body: { attachmentId: `att-${name}`, size: 10 } });
  return {
    id, threadId, labelIds, internalDate: String(Date.parse(at)),
    payload: {
      mimeType: "multipart/mixed",
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      parts,
    },
  };
}

const header = (message, name) =>
  message.payload.headers.find((item) => item.name.toLowerCase() === name)?.value ?? "";

export async function startFakeGmail({ address = "evoadmissions@gmail.com", pageSize = 100 } = {}) {
  const state = {
    clientId: "fake-client", clientSecret: "fake-secret", address, pageSize,
    messages: [], historyId: 100, oldestHistory: 0, codes: new Map(), refresh: new Set(), access: new Set(),
    sent: [], calls: [], failSend: null, goneThreads: new Set(),
    grantedScope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
  };
  const add = (message) => {
    state.historyId += 1;
    state.messages.push({ ...message, historyId: state.historyId });
    return message;
  };
  const grant = () => {
    const token = `access-${randomBytes(6).toString("hex")}`;
    state.access.add(token);
    return token;
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const format = url.searchParams.get("format");
    state.calls.push(`${request.method} ${url.pathname}${format ? `?${format}` : ""}`);

    if (url.pathname === "/o/oauth2/v2/auth") {
      const code = `code-${randomBytes(6).toString("hex")}`;
      state.codes.set(code, { challenge: url.searchParams.get("code_challenge"), redirectUri: url.searchParams.get("redirect_uri") });
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state"));
      back.searchParams.set("scope", url.searchParams.get("scope"));
      response.writeHead(302, { location: back.toString() });
      return response.end();
    }
    if (url.pathname === "/token") {
      const form = new URLSearchParams(raw);
      if (form.get("client_id") !== state.clientId || form.get("client_secret") !== state.clientSecret) {
        return json(response, 401, { error: "invalid_client" });
      }
      if (form.get("grant_type") === "refresh_token") {
        return state.refresh.has(form.get("refresh_token"))
          ? json(response, 200, { access_token: grant(), expires_in: 3599 })
          : json(response, 400, { error: "invalid_grant" });
      }
      const issued = state.codes.get(form.get("code"));
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!issued || issued.challenge !== challenge || issued.redirectUri !== form.get("redirect_uri")) {
        return json(response, 400, { error: "invalid_grant" });
      }
      state.codes.delete(form.get("code"));
      const refresh = `refresh-${randomBytes(6).toString("hex")}`;
      state.refresh.add(refresh);
      return json(response, 200, {
        access_token: grant(), refresh_token: refresh, expires_in: 3599,
        scope: state.grantedScope,
      });
    }
    if (url.pathname === "/revoke") {
      const token = new URLSearchParams(raw).get("token");
      return state.refresh.delete(token) ? json(response, 200, {}) : json(response, 400, { error: "invalid_token" });
    }

    if (!state.access.has((request.headers.authorization ?? "").replace("Bearer ", ""))) {
      return json(response, 401, { error: { code: 401, status: "UNAUTHENTICATED" } });
    }
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/profile") return json(response, 200, { emailAddress: state.address, historyId: String(state.historyId) });
    if (path === "/history") {
      const start = Number(url.searchParams.get("startHistoryId"));
      if (start < state.oldestHistory) return json(response, 404, { error: { code: 404, status: "NOT_FOUND" } });
      const added = state.messages.filter((item) => item.historyId > start);
      const offset = Number(url.searchParams.get("pageToken") ?? 0);
      const page = added.slice(offset, offset + state.pageSize);
      return json(response, 200, {
        history: page.map((item) => ({ id: String(item.historyId), messagesAdded: [{ message: { id: item.id, threadId: item.threadId, labelIds: item.labelIds } }] })),
        historyId: String(state.historyId),
        ...(offset + state.pageSize < added.length ? { nextPageToken: String(offset + state.pageSize) } : {}),
      });
    }
    if (path === "/messages/send") {
      if (state.failSend) return json(response, state.failSend, { error: { code: state.failSend } });
      const body = JSON.parse(raw);
      if (state.goneThreads.has(body.threadId)) return json(response, 404, { error: { code: 404, status: "NOT_FOUND" } });
      const id = `5e${state.sent.length.toString(16).padStart(6, "0")}`;
      state.sent.push({ id, threadId: body.threadId ?? id, mail: Buffer.from(body.raw, "base64url").toString() });
      return json(response, 200, { id, threadId: body.threadId ?? id });
    }
    if (path === "/messages") {
      const wanted = [...(url.searchParams.get("q") ?? "").matchAll(/(from|to|cc|bcc):([^\s{}]+)/gu)];
      const found = state.messages.filter((item) => !item.labelIds.some((label) => ["SPAM", "TRASH"].includes(label))
        && wanted.some(([, field, value]) => header(item, field).toLowerCase().includes(value.toLowerCase())));
      const offset = Number(url.searchParams.get("pageToken") ?? 0);
      return json(response, 200, {
        messages: found.slice(offset, offset + state.pageSize).map(({ id, threadId }) => ({ id, threadId })),
        ...(offset + state.pageSize < found.length ? { nextPageToken: String(offset + state.pageSize) } : {}),
      });
    }
    const one = /^\/messages\/([^/]+)(?:\/attachments\/([^/]+))?$/u.exec(path);
    const message = one && state.messages.find((item) => item.id === one[1]);
    if (!message) return json(response, 404, { error: { code: 404, status: "NOT_FOUND" } });
    if (one[2]) return json(response, 200, { data: b64("part data") });
    if (url.searchParams.get("format") === "metadata") {
      const names = url.searchParams.getAll("metadataHeaders").map((name) => name.toLowerCase());
      return json(response, 200, {
        id: message.id, threadId: message.threadId, labelIds: message.labelIds, internalDate: message.internalDate,
        payload: { headers: message.payload.headers.filter((item) => names.includes(item.name.toLowerCase())) },
      });
    }
    return json(response, 200, { ...message, historyId: undefined });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, state, add, close: () => new Promise((resolve) => server.close(resolve)) };
}
