// Завершение входа в ящик: код → токены. Подключается только общий ящик evoadmissions@gmail.com с обоими разрешениями.
import { createGmailApi } from "./api.ts";
import { B2B_GMAIL_ADDRESS, GMAIL_SCOPES, type GmailConfig } from "./config.ts";
import { exchangeGmailCode, revokeGmailToken } from "./oauth.ts";

export type GmailSignInOutcome = Readonly<
  | { status: "ok"; refreshToken: string }
  /** `no_offline` — Google не выдал refresh token. */
  | { status: "wrong_account" | "missing_scope" | "no_offline" }
>;

export async function completeGmailSignIn(
  config: GmailConfig,
  input: Readonly<{ code: string; verifier: string; redirectUri: string }>,
  fetchImpl: typeof fetch = fetch,
): Promise<GmailSignInOutcome> {
  const tokens = await exchangeGmailCode(config, input, fetchImpl);
  // Отзываем только доступ чужого ящика: отзыв у Google снимает весь доступ приложения к аккаунту, то есть убил бы и
  // действующее подключение общего ящика («Переподключить» без одной галочки). Отказанный токен нигде не хранится.
  // Чей это ящик, спрашиваем при любом из двух разрешений: без этого чужой доступ с одной галочкой остался бы.
  if (GMAIL_SCOPES.some((scope) => tokens.scopes.includes(scope))) {
    const { emailAddress } = await createGmailApi(config, tokens.accessToken, fetchImpl).profile();
    if (emailAddress.trim().toLowerCase() !== B2B_GMAIL_ADDRESS) {
      await revokeGmailToken(config, tokens.refreshToken ?? tokens.accessToken, fetchImpl);
      return { status: "wrong_account" };
    }
  }
  if (!GMAIL_SCOPES.every((scope) => tokens.scopes.includes(scope))) return { status: "missing_scope" };
  if (!tokens.refreshToken) return { status: "no_offline" };
  return { status: "ok", refreshToken: tokens.refreshToken };
}
