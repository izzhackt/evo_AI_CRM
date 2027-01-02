import "server-only";

/**
 * «Gmail для B2B»: состояние, вход и отключение. Вызывают только действия настроек и адрес возврата из Google, после
 * проверки, что это администратор не в просмотре. Refresh token попадает в базу только зашифрованным и наружу не
 * отдаётся.
 */
import { completeGmailSignIn } from "../integrations/gmail/connect.ts";
import { B2B_GMAIL_ADDRESS, readGmailConfig, type GmailConfig } from "../integrations/gmail/config.ts";
import { createGmailSignIn, gmailAuthorizationUrl, gmailStateHash, revokeGmailToken } from "../integrations/gmail/oauth.ts";
import { gmailTokenContext, openGmailToken, sealGmailToken } from "../integrations/gmail/token.ts";
import { PRODUCTION_STAFF_ORIGIN } from "../platform-public-origin.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { parseB2bGmailStatus, type B2bGmailView } from "../v3/b2b-gmail.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

const CALLBACK_PATH = "/api/v3/b2b-gmail/callback";

export const gmailServerConfig = (): GmailConfig | null => {
  try {
    return readGmailConfig(process.env);
  } catch {
    return null;
  }
};

/** Локальный компьютер разработчика — свой адрес, иначе боевой. Google всё равно пускает только записанные адреса. */
export function b2bGmailOrigin(host: string | null): string {
  return host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(host) ? `http://${host}` : PRODUCTION_STAFF_ORIGIN;
}

export const userRpc = async (name: string, args: Record<string, unknown>) => {
  const client = await createSupabaseServerClient();
  return client.schema("platform").rpc(name, args);
};

export const serviceRpc = async (name: string, args: Record<string, unknown>) => {
  const client = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig(process.env));
  return client.schema("platform").rpc(name, args);
};

export async function readB2bGmailView(organizationId: string, readOnly: boolean): Promise<B2bGmailView> {
  let status = null;
  try {
    const { data, error } = await userRpc("b2b_gmail_status_v1", { p_organization_id: organizationId });
    status = error ? null : parseB2bGmailStatus(data);
  } catch { /* «не удалось прочитать» на экране */ }
  return { configured: gmailServerConfig() !== null, status, readOnly };
}

/** Адрес Google для входа или код ответа, почему вход не начат. */
export async function startB2bGmailSignIn(organizationId: string, host: string | null): Promise<{ url: string } | { notice: string }> {
  const settings = gmailServerConfig();
  if (!settings) return { notice: "not_configured" };
  const signIn = createGmailSignIn();
  const { error } = await userRpc("b2b_gmail_oauth_start_v1", {
    p_organization_id: organizationId, p_state_sha256: gmailStateHash(signIn.state), p_code_verifier: signIn.verifier,
  });
  if (error) return { notice: "unavailable" };
  return {
    url: gmailAuthorizationUrl(settings, {
      redirectUri: `${b2bGmailOrigin(host)}${CALLBACK_PATH}`, state: signIn.state, challenge: signIn.challenge,
    }),
  };
}

/** Возврат из Google. Код ответа — из `B2B_GMAIL_NOTICES`. */
export async function finishB2bGmailSignIn(
  organizationId: string,
  host: string | null,
  params: Readonly<{ code: string | null; state: string | null; error: string | null }>,
): Promise<string> {
  const settings = gmailServerConfig();
  if (!settings) return "not_configured";
  if (!params.state) return "expired";
  try {
    const taken = await userRpc("b2b_gmail_oauth_take_v1", {
      p_organization_id: organizationId, p_state_sha256: gmailStateHash(params.state),
    });
    if (taken.error) return "unavailable";
    const ticket = taken.data as { status?: string; codeVerifier?: string; membershipId?: string };
    if (ticket.status !== "ok" || !ticket.codeVerifier || !ticket.membershipId) return "expired";
    if (params.error || !params.code) return "denied";
    const outcome = await completeGmailSignIn(settings, {
      code: params.code, verifier: ticket.codeVerifier, redirectUri: `${b2bGmailOrigin(host)}${CALLBACK_PATH}`,
    });
    if (outcome.status !== "ok") return outcome.status;
    const saved = await serviceRpc("b2b_gmail_connect_v1", {
      p_organization_id: organizationId, p_membership_id: ticket.membershipId, p_address: B2B_GMAIL_ADDRESS,
      p_token_ciphertext: sealGmailToken(settings.tokenKey, outcome.refreshToken, gmailTokenContext(organizationId)),
    });
    // Не записалось — токен просто не храним: отзыв снял бы и действующее подключение.
    if (saved.error || (saved.data as { status?: string }).status !== "connected") return "unavailable";
    return "connected";
  } catch {
    return "unavailable";
  }
}

/** Отзывает доступ в Google и удаляет токен из базы. Удаляет, даже если Google не ответил. */
export async function disconnectB2bGmail(organizationId: string): Promise<string> {
  const settings = gmailServerConfig();
  let revoked = false;
  try {
    const stored = await serviceRpc("b2b_gmail_token_v1", { p_organization_id: organizationId });
    const row = stored.data as { status?: string; tokenCiphertext?: string } | null;
    if (settings && row?.status === "ok" && row.tokenCiphertext) {
      const token = openGmailToken(settings.tokenKey, row.tokenCiphertext, gmailTokenContext(organizationId));
      revoked = await revokeGmailToken(settings, token);
    }
  } catch { /* токен не читается или Google молчит: всё равно удаляем у себя */ }
  const { data, error } = await userRpc("b2b_gmail_disconnect_v1", { p_organization_id: organizationId });
  if (error) return "unavailable";
  return (data as { status?: string }).status === "disconnected" && !revoked ? "not_revoked" : "disconnected";
}
