import Link from "next/link";

import { Card } from "@/components/ui";
import type { StudentApplication } from "@/lib/student-application-contract";
import { cabinetWords } from "@/lib/v3/cabinet-wording";

import { ApplicationDecision } from "../admissions/StudentApplications";
import { StatusChip } from "../blocks/StatusChip";
import { CASE_CABINET_ID } from "./cabinet-card-view";
import { LEAD_CABINET_ID, type LeadCabinetView } from "./lead-cabinet-view";
import { RegistrationLinkAction } from "./RegistrationLinkAction";
import { buildV3ProfileHref } from "./types";

/**
 * «Кабинет студента» в карточке лида (срез 3 ряда, 04.12.2026): то же слово и те же состояния, что у карточки дела.
 * Состояние и действие приходят готовыми из `leadCabinetView` (его считает сервер); здесь только разметка. Кабинет с
 * паролем из лида не открывается: рядом со словом ссылка на карточку кабинета в деле.
 */
export function LeadCabinet({ view, application, requestId, leadId, caseLink, bare = false }: Readonly<{
  view: LeadCabinetView;
  application: StudentApplication | null;
  requestId: string;
  leadId: string | null;
  /** «Открыть дело» — только тому, кто открывает дела (без `admissions.read` ссылка вела бы в пустоту). Без значения по умолчанию: каждый вызов решает сам. */
  caseLink: boolean;
  /** Lead 360 (Э4): группа без своей карточки — заголовок у раскрытия. */
  bare?: boolean;
}>) {
  const body = (
    <div className={bare ? "space-y-3" : "space-y-3 px-4 py-3"} data-testid="lead-cabinet" data-state={view.state}>
      <div><StatusChip label={view.word} tone={view.tone} /></div>
      {view.lines.length > 0 ? (
        <div className="space-y-1">
          {view.lines.map((line) => (
            <p key={line} className="whitespace-pre-wrap break-words t-body-compact text-fg-2">{line}</p>
          ))}
        </div>
      ) : null}
      {view.caseId && caseLink ? (
        <Link
          className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg"
          href={`${buildV3ProfileHref({ leadId: null, studentCaseId: view.caseId }, "overview")}#${CASE_CABINET_ID}`}
        >
          {cabinetWords.lead.openCase}
        </Link>
      ) : null}
      {view.action === "decide" && application ? <ApplicationDecision application={application} requestId={requestId} quiet registration /> : null}
      {view.action === "link" && leadId ? <RegistrationLinkAction leadId={leadId} /> : null}
    </div>
  );
  return bare ? body : <Card title={cabinetWords.title} id={LEAD_CABINET_ID}>{body}</Card>;
}
