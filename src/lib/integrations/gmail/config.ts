// Единая точка интеграции с Google (правило владельца 04.12.2026): здесь и только здесь CRM говорит с Gmail. Пакет
// googleapis не берём: нужно семь простых HTTP-вызовов, а он тянет десятки мегабайт ради этого. Настройки читаются из
// окружения, ключи и токены не попадают ни в ошибки, ни в журнал.

/** Единственный ящик, который можно подключить (план §6.2.3). То же значение стоит проверкой в базе. */
export const B2B_GMAIL_ADDRESS = "evoadmissions@gmail.com";

export const GMAIL_SCOPES = Object.freeze([
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
]);

export type GmailEndpoints = Readonly<{ authorizeUrl: string; tokenUrl: string; revokeUrl: string; apiUrl: string }>;

export type GmailConfig = Readonly<{
  clientId: string;
  clientSecret: string;
  /** 32 байта для шифрования refresh token в базе. */
  tokenKey: Buffer;
  endpoints: GmailEndpoints;
}>;

const GOOGLE: GmailEndpoints = Object.freeze({
  authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  apiUrl: "https://gmail.googleapis.com/gmail/v1/users/me",
});

/** Поддельный Google для проверок: только на этом же компьютере, на боевом сервере переменной быть не может. */
function testEndpoints(base: string): GmailEndpoints {
  const url = new URL(base);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("EVO_B2B_GMAIL_TEST_BASE_URL must be a local http address");
  }
  const origin = url.origin;
  return Object.freeze({
    authorizeUrl: `${origin}/o/oauth2/v2/auth`, tokenUrl: `${origin}/token`, revokeUrl: `${origin}/revoke`,
    apiUrl: `${origin}/gmail/v1/users/me`,
  });
}

type Environment = Readonly<Record<string, string | undefined>>;

/** `null`, если ящик не настроен на сервере. Настроен наполовину — ошибка: её видит тот, кто настраивает. */
export function readGmailConfig(env: Environment): GmailConfig | null {
  const clientId = env.EVO_B2B_GMAIL_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.EVO_B2B_GMAIL_CLIENT_SECRET?.trim() ?? "";
  const key = env.EVO_B2B_GMAIL_TOKEN_KEY?.trim() ?? "";
  if (!clientId && !clientSecret && !key) return null;
  const tokenKey = Buffer.from(key, "base64");
  if (!clientId || !clientSecret || tokenKey.length !== 32) {
    throw new Error("Gmail B2B settings are incomplete: client id, client secret and a 32-byte token key are required");
  }
  const test = env.EVO_B2B_GMAIL_TEST_BASE_URL?.trim();
  return Object.freeze({ clientId, clientSecret, tokenKey, endpoints: test ? testEndpoints(test) : GOOGLE });
}
