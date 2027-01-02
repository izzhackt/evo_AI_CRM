// Вход в ящик: OAuth 2.0 с доступом офлайн, `state` и PKCE (план §6.2.3).
import { createHash, randomBytes } from "node:crypto";

import { B2B_GMAIL_ADDRESS, GMAIL_SCOPES, type GmailConfig } from "./config.ts";
import { GmailError } from "./errors.ts";
import { gmailJson } from "./http.ts";

export const gmailStateHash = (state: string): string => createHash("sha256").update(state).digest("hex");

/** Случайные `state` и `code_verifier` (RFC 7636) и проверка для адреса входа. */
export function createGmailSignIn(): Readonly<{ state: string; verifier: string; challenge: string }> {
  const verifier = randomBytes(48).toString("base64url");
  return {
    state: randomBytes(32).toString("base64url"),
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}

export function gmailAuthorizationUrl(
  config: GmailConfig,
  input: Readonly<{ redirectUri: string; state: string; challenge: string }>,
): string {
  const url = new URL(config.endpoints.authorizeUrl);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    // Всегда показывать согласие: без него Google не выдаёт refresh token повторно.
    prompt: "consent",
    state: input.state,
    code_challenge: input.challenge,
    code_challenge_method: "S256",
    login_hint: B2B_GMAIL_ADDRESS,
  }).toString();
  return url.toString();
}

const form = (values: Record<string, string>) => ({
  method: "POST" as const,
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(values).toString(),
});

async function tokenCall(config: GmailConfig, values: Record<string, string>, fetchImpl: typeof fetch) {
  try {
    return await gmailJson(fetchImpl, config.endpoints.tokenUrl, form({
      client_id: config.clientId, client_secret: config.clientSecret, ...values,
    }));
  } catch (error) {
    if (error instanceof GmailError && error.reason === "invalid_grant") throw new GmailError("revoked", error.status);
    if (error instanceof GmailError && error.reason === "invalid_client") throw new GmailError("config", error.status);
    throw error;
  }
}

export async function exchangeGmailCode(
  config: GmailConfig,
  input: Readonly<{ code: string; verifier: string; redirectUri: string }>,
  fetchImpl: typeof fetch = fetch,
): Promise<Readonly<{ accessToken: string; refreshToken: string | null; scopes: readonly string[] }>> {
  const body = await tokenCall(config, {
    grant_type: "authorization_code", code: input.code, code_verifier: input.verifier, redirect_uri: input.redirectUri,
  }, fetchImpl);
  if (typeof body.access_token !== "string") throw new GmailError("unavailable");
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
    scopes: typeof body.scope === "string" ? body.scope.split(" ").filter(Boolean) : [],
  };
}

/** `revoked` — доступ отозван или истёк: синхронизация останавливается до нового подключения. */
export async function refreshGmailAccessToken(
  config: GmailConfig,
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const body = await tokenCall(config, { grant_type: "refresh_token", refresh_token: refreshToken }, fetchImpl);
  if (typeof body.access_token !== "string") throw new GmailError("unavailable");
  return body.access_token;
}

/** `true`, если Google подтвердил отзыв или токен уже недействителен. */
export async function revokeGmailToken(
  config: GmailConfig,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    await gmailJson(fetchImpl, config.endpoints.revokeUrl, form({ token }));
    return true;
  } catch (error) {
    return error instanceof GmailError && error.reason === "invalid_token";
  }
}
