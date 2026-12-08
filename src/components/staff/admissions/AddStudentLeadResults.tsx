import Link from "next/link";

import type { AdmissionsLeadPick } from "@/lib/admissions-from-lead-contract";
import { LEAD_DIRECTIONS } from "@/lib/platform-manual-lead-contract";

import { TEXT_ACTION } from "./AddStudentFields";

/** Направление лида словом; неизвестный код не показывается. */
export function leadDirectionLabel(direction: string | null): string | null {
  return direction !== null && Object.hasOwn(LEAD_DIRECTIONS, direction)
    ? LEAD_DIRECTIONS[direction as keyof typeof LEAD_DIRECTIONS] : null;
}

/** Вторая строка лида: телефон, направление, продажник — не больше трёх данных. */
export function leadMeta(lead: AdmissionsLeadPick): string {
  return [lead.phone, leadDirectionLabel(lead.direction), lead.salesOwnerName ? `Продажник: ${lead.salesOwnerName}` : null]
    .filter(Boolean).join(" · ");
}

export function caseHref(studentCaseId: string): string {
  return `/profile?case=${encodeURIComponent(studentCaseId)}`;
}

/**
 * Найденные лиды «Из лидов»: строка 44 px — имя и одна строка данных. Лид без дела выбирается нажатием; у лида с делом
 * в работе вместо выбора — «Открыть дело» (второе дело не создаётся).
 */
export function AddStudentLeadResults({ leads, onPick }: Readonly<{
  leads: readonly AdmissionsLeadPick[];
  onPick: (lead: AdmissionsLeadPick) => void;
}>) {
  return (
    <ul className="divide-y divide-border rounded-card border border-border bg-surface" data-testid="v3-add-student-lead-results">
      {leads.map((lead) => (
        <li key={lead.leadId} className="flex min-h-11 items-center gap-3 px-3 py-1.5">
          {lead.studentCaseId ? (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate t-body-compact text-fg">{lead.name}</span>
                <span className="block truncate t-meta text-fg-2">{leadMeta(lead)}</span>
              </span>
              <Link href={caseHref(lead.studentCaseId)} className={`${TEXT_ACTION} shrink-0`}>Открыть дело</Link>
            </>
          ) : (
            <button type="button" onClick={() => onPick(lead)} data-testid="v3-add-student-lead-option"
              className="-mx-3 -my-1.5 flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-nav px-3 py-1.5 text-start hover:bg-surface-2">
              <span className="block max-w-full truncate t-body-compact text-fg">{lead.name}</span>
              <span className="block max-w-full truncate t-meta text-fg-2">{leadMeta(lead)}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
