import "server-only";

import { isStaffPreview } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import type { StaffDirection } from "../study-countries.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { parseStaffOwnDirections } from "./admissions-pipeline-country.ts";

/**
 * «Направления» из карточки самого сотрудника — подсказка экрану (страна «Воронки поступления» по умолчанию), не право.
 * Просмотр роли администратором — не человек: направлений нет. Любой отказ или ошибка, в том числе база до 393, — пустой
 * список: экран открывается, как раньше, на всех странах.
 */
export async function readStaffOwnDirections(actor: ActivePlatformActor): Promise<readonly StaffDirection[]> {
  if (isStaffPreview(actor)) return [];
  try {
    const { data, error } = await (await createSupabaseServerClient())
      .schema("platform").rpc("staff_own_directions_v1", { p_organization_id: actor.organizationId });
    return error ? [] : parseStaffOwnDirections(data);
  } catch {
    return [];
  }
}
