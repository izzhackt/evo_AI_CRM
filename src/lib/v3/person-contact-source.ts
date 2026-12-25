import "server-only";
import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import {
  decodePersonContact, personContactErrorStatus,
  type PersonContactEdit, type PersonContactResult, type PersonContactTarget,
} from "../person-contact-contract.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * Имя, телефон, почта и направление в карточке (миграция 457). Право на саму запись проверяет база; просмотр роли
 * для базы неотличим от admin, поэтому отказ — здесь, до любого вызова.
 */
const PERMISSION = { lead: "lead.sales.workflow.manage", case: "profile.manage" } as const;

async function call(
  actor: ActivePlatformActor, target: PersonContactTarget, name: string, args: Record<string, unknown>, pick: (data: unknown) => unknown,
): Promise<PersonContactResult> {
  if (isStaffPreview(actor) || !staffHasPermission(actor, PERMISSION[target.subject])) return { status: "forbidden" };
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc(name, {
      p_subject: target.subject, p_subject_id: target.id, ...args,
    });
    if (error) return { status: personContactErrorStatus(error) };
    const contact = decodePersonContact(pick(data), target);
    return contact ? { status: "ready", contact } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export function readPersonContact(actor: ActivePlatformActor, target: PersonContactTarget): Promise<PersonContactResult> {
  return call(actor, target, "read_person_contact_v1", {}, (data) => data);
}

export function updatePersonContact(actor: ActivePlatformActor, edit: PersonContactEdit): Promise<PersonContactResult> {
  return call(actor, edit.target, "update_person_contact_v1", {
    p_request_id: edit.requestId, p_expected: edit.expected, p_values: edit.values,
  }, (data) => {
    const saved = data as { status?: unknown; request_id?: unknown; contact?: unknown } | null;
    return saved?.status === "saved" && saved.request_id === edit.requestId ? saved.contact : null;
  });
}
