import "server-only";

import { onecAdapter, type OnecResult } from "../integrations/onec/index.ts";
import type { OnecStatus } from "../integrations/onec/model.ts";
import { staffCanFinanceTabHint } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/** Адаптер 1С под сотрудником: тот же, что у «Долгов», — админ или «Полный просмотр финансов» на всю организацию; решает база. */
export async function onecForActor(actor: ActivePlatformActor) {
  if (!staffCanFinanceTabHint(actor)) return null;
  const client = await createSupabaseServerClient();
  return onecAdapter((name, args) => client.schema("platform").rpc(name, args), actor.organizationId);
}

/** «Выгружено до…» и что накопилось. */
export async function readOnecStatus(actor: ActivePlatformActor): Promise<OnecResult<OnecStatus>> {
  const adapter = await onecForActor(actor);
  return adapter ? adapter.status() : { status: "denied" };
}
