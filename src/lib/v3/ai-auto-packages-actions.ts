"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformMutationCapability } from "@/lib/platform-guards";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { aiAutoPackageProblem } from "./ai-auto-packages.ts";
import { QUICK_REPLIES_ROUTE } from "./quick-replies-editor.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Разрешить или запретить пакет для автоответа. Что это может только администратор, решает база. `null` — получилось. */
export async function setAiAutoPackageAction(packageId: string, allowed: boolean): Promise<string | null> {
  if (!UUID.test(packageId) || typeof allowed !== "boolean") return "Не получилось. Обновите страницу.";
  const actor = await requirePlatformMutationCapability("sales.write", QUICK_REPLIES_ROUTE);
  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("ai_agent_auto_package_set_v1", {
    p_organization_id: actor.organizationId, p_node_id: packageId, p_allowed: allowed,
  });
  if (error) {
    if (error.code === "42501") return "Это может только администратор.";
    if (error.code === "P0002") return "Пакет не найден. Обновите страницу.";
    const problem = /^ai_auto_package_([a-z_]+)$/u.exec(error.message)?.[1];
    return problem ? `${aiAutoPackageProblem(problem)}.` : "Не получилось. Повторите.";
  }
  revalidatePath(QUICK_REPLIES_ROUTE);
  return null;
}
