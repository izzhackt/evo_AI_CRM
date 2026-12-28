"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { ADMIN_ROLE_PREVIEW_COOKIE } from "./platform-auth";
import { createSupabaseServerClient } from "./supabase/server";
import { VIEW_AS_COOKIE, VIEW_AS_MAX_AGE_SECONDS, viewAsTarget } from "./view-as";

/** Открыть CRM глазами сотрудника. Можно ли это, решает база (только администратор) и пишет в журнал. */
export async function startViewAsAction(membershipId: string): Promise<void> {
  const target = viewAsTarget(membershipId);
  if (target) {
    // Выбирает всегда сам администратор, даже если уже смотрит чужими глазами.
    const client = await createSupabaseServerClient({ ownIdentity: true });
    const { error } = await client.schema("platform").rpc("start_view_as_v1", { p_membership_id: target });
    if (!error) {
      const store = await cookies();
      store.delete(ADMIN_ROLE_PREVIEW_COOKIE);
      store.set(VIEW_AS_COOKIE, target, {
        httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
        path: "/", maxAge: VIEW_AS_MAX_AGE_SECONDS,
      });
    }
  }
  redirect("/");
}

export async function stopViewAsAction(): Promise<void> {
  (await cookies()).delete(VIEW_AS_COOKIE);
  redirect("/");
}
