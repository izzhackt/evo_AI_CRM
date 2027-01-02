import { GmailError, gmailErrorFor, gmailReason } from "./errors.ts";

/** Один запрос без повторов: повторит следующий проход синхронизации. */
export async function gmailJson(
  fetchImpl: typeof fetch,
  url: string,
  init: Readonly<{ method: "GET" | "POST"; headers?: Record<string, string>; body?: string; timeoutMs?: number }>,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: init.method, headers: init.headers, body: init.body, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
  } catch {
    throw new GmailError("unavailable");
  }
  let body: unknown = null;
  try {
    const text = await response.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    if (response.ok) throw new GmailError("unavailable", response.status);
  }
  if (!response.ok) throw gmailErrorFor(response.status, gmailReason(body));
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new GmailError("unavailable", response.status);
  }
  return body as Record<string, unknown>;
}
