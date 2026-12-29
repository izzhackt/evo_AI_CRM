import "server-only";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { canUsePhone } from "./phone-access.ts";
import { readPhoneStateBody, type PhoneState } from "./phone.ts";

/** Первое состояние телефона вместе со страницей; любой сбой — «телефона нет», страница от него не зависит. */
export async function readPhoneState(actor: ActivePlatformActor): Promise<PhoneState | null> {
  if (!canUsePhone(actor)) return null;
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform")
      .rpc("telephony_phone_state_v1", { p_organization_id: actor.organizationId }, { get: true });
    return error ? null : readPhoneStateBody(data);
  } catch {
    return null;
  }
}
