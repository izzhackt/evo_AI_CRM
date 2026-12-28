import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";

/** Телефон есть у сотрудника с правом звонить; в «Смотреть как» и просмотре роли его нет: чужой звонок не показывают. */
export function canUsePhone(actor: ActivePlatformActor): boolean {
  return !isStaffPreview(actor) && !actor.viewOnly && staffHasPermission(actor, "telephony.call.dial");
}
