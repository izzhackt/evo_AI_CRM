"use server";

import { staffHasPermission } from "../platform-access";
import { requirePlatformStaffActor } from "../platform-guards";
import { canUsePhone } from "./phone-access";
import { readPipelineOwnerOptions } from "./pipeline-source";

export type PhoneLeadOwner = Readonly<{ id: string; displayName: string }>;

/** Ответственные для «Создать лида» со звонка — то же чтение, что у «Добавить лида» в «Заявках»; null — чтение не удалось. */
export async function readPhoneLeadOwnersAction(): Promise<readonly PhoneLeadOwner[] | null> {
  const actor = await requirePlatformStaffActor();
  if (!canUsePhone(actor) || !staffHasPermission(actor, "lead.sales.workflow.manage")) return null;
  const page = await readPipelineOwnerOptions(actor).catch(() => null);
  return page ? page.rows.map((owner) => ({ id: owner.membershipId, displayName: owner.displayLabel })) : null;
}
