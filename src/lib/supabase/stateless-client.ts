import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { SupabasePublicConfig } from "./config.ts";

/**
 * Клиент Supabase без сессии: без cookie-адаптера, без хранилища PKCE-верификатора, без сохранения и обновления
 * сессии и без чтения токена из URL. Один на все серверные места, где нужен такой клиент (правило владельца
 * 04.12.2026: одна точка на поставщика). `accessToken` — заголовок `Authorization: Bearer …` для запросов от
 * имени пользователя (сам токен проверяется отдельно, `auth.getClaims`); `flowType: "implicit"` — для ссылок из
 * письма, которые должны открываться на любом устройстве.
 */
export function createStatelessSupabaseClient(
  config: SupabasePublicConfig,
  options: Readonly<{ accessToken?: string; flowType?: "implicit" }> = {},
): SupabaseClient {
  return createClient(config.url, config.publishableKey, {
    ...(options.accessToken === undefined
      ? {}
      : { global: { headers: { Authorization: `Bearer ${options.accessToken}` } } }),
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      ...(options.flowType === undefined ? {} : { flowType: options.flowType }),
    },
  });
}
