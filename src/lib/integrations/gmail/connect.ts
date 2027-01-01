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
  // Отказ — выданное Google доступом не оставляем.
  const refuse = async (status: "wrong_account" | "missing_scope" | "no_offline") => {
    await revokeGmailToken(config, tokens.refreshToken ?? tokens.accessToken, fetchImpl);
    return { status };
  };
  if (!GMAIL_SCOPES.every((scope) => tokens.scopes.includes(scope))) return refuse("missing_scope");
  const { emailAddress } = await createGmailApi(config, tokens.accessToken, fetchImpl).profile();
  if (emailAddress.trim().toLowerCase() !== B2B_GMAIL_ADDRESS) return refuse("wrong_account");
  if (!tokens.refreshToken) return refuse("no_offline");
  return { status: "ok", refreshToken: tokens.refreshToken };
}
