import type { ActivePlatformActor } from "../platform-auth.ts";
import { staffPresentationCan, staffWorksSales } from "../platform-access.ts";

export type V3InboxCanonicalContext = Readonly<{
  leadId: string | null;
  studentCaseId: string | null;
}>;

/** Куда ведёт шапка чата: у продаж — карточка лида, у куратора — дело студента. */
export function v3InboxProfileHref(
  actor: ActivePlatformActor,
  context: V3InboxCanonicalContext,
): string | null {
  if (
    staffPresentationCan(actor, "sales.read") &&
    staffWorksSales(actor) &&
    context.leadId
  ) {
    return `/profile?id=${context.leadId}`;
  }
  if (staffPresentationCan(actor, "admissions.read") && context.studentCaseId) {
    return `/profile?case=${context.studentCaseId}`;
  }
  return null;
}
