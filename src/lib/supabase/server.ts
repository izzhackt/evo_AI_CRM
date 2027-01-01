import { AsyncLocalStorage } from "node:async_hooks";

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { getSupabasePublicConfig } from "./config.ts";
import { createStatelessSupabaseClient } from "./stateless-client.ts";
import { SESSION_ONLY_COOKIE, sessionAwareCookieOptions } from "../session-cookie.ts";
import { VIEW_AS_COOKIE, VIEW_AS_REFUSED_COOKIE, setViewAsNotice, setViewAsReader, viewAsFetch, viewAsTarget } from "../view-as.ts";

// Привилегированный клиент сам cookie не читает: «кого смотрят» в этом запросе он узнаёт отсюда.
setViewAsReader(async () => {
  try {
    return viewAsTarget((await cookies()).get(VIEW_AS_COOKIE)?.value);
  } catch {
    return null; // вне запроса смотреть некому
  }
});

const unasked = new AsyncLocalStorage<true>();
setViewAsNotice({
  quiet: (work) => unasked.run(true, work),
  async report() {
    if (unasked.getStore()) return;
    try {
      // Читает страница (view-as/ViewOnlyNotice), поэтому не httpOnly; в ней только «был отказ».
      (await cookies()).set(VIEW_AS_REFUSED_COOKIE, "1", {
        sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 10,
      });
    } catch { /* рендер страницы cookie не пишет: там и сообщать не о чем */ }
  },
});

export type SupabaseServerContext = Readonly<{
  client: SupabaseClient;
}>;

/**
 * sessionOnly: вход «Это моё устройство» без галочки; без параметра решает cookie SESSION_ONLY_COOKIE.
 * ownIdentity: от себя, даже когда администратор смотрит чужими глазами (выбор сотрудника и выход).
 */
export async function createSupabaseServerClient(
  settings: Readonly<{ sessionOnly?: boolean; ownIdentity?: boolean }> = {},
): Promise<SupabaseClient> {
  const config = getSupabasePublicConfig();
  const cookieStore = await cookies();
  const viewing = settings.ownIdentity ? null : viewAsTarget(cookieStore.get(VIEW_AS_COOKIE)?.value);

  return createServerClient(config.url, config.publishableKey, {
    ...(viewing ? { global: { fetch: viewAsFetch(viewing) } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(
        cookiesToSet: Array<{
          name: string;
          value: string;
          options: CookieOptions;
        }>,
      ) {
        const sessionOnly = settings.sessionOnly ?? cookieStore.get(SESSION_ONLY_COOKIE)?.value === "1";
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, sessionAwareCookieOptions(value, options, sessionOnly));
          }
        } catch {
          // Server Components cannot write cookies. The root proxy refreshes
          // them before protected rendering; Actions and Route Handlers can
          // write them normally.
        }
      },
    },
  });
}

export async function createSupabaseServerContext(): Promise<SupabaseServerContext> {
  return { client: await createSupabaseServerClient() };
}

/**
 * PORT-8a (ADR 0030 «Решение» п. 2): a request-scoped client for the native
 * bearer transport of the two student document route handlers. Every
 * PostgREST call carries the caller's own access token (`auth.uid()` comes
 * from that token), the cookie store is deliberately not connected, and no
 * session is persisted or refreshed. The token itself is verified separately
 * with `auth.getClaims(<jwt>)` before any authority is derived from it.
 */
export function createSupabaseBearerServerClient(
  accessToken: string,
): SupabaseClient {
  return createStatelessSupabaseClient(getSupabasePublicConfig(), { accessToken });
}
