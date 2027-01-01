import "server-only";

import type { ActivePlatformActor } from "@/lib/platform-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseAiAutoPackages, type AiAutoPackages } from "./ai-auto-packages.ts";

/** Отметки «для автоответа» под сессией сотрудника. `null` — прочитать не удалось или нет доступа к ИИ: строки нет. */
export async function readAiAutoPackages(actor: ActivePlatformActor): Promise<AiAutoPackages | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("ai_agent_auto_packages_v1", { p_organization_id: actor.organizationId });
  return error ? null : parseAiAutoPackages(data);
}
