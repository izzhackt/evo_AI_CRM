import { Suspense } from "react";

import { CARD_FRAME } from "@/components/kit/card-classes";
import { KeyFacts } from "@/components/kit/KeyFacts";
import { formatStudentApplicationAnswers, submittedDate } from "@/lib/student-application-presentation";
import { PROFILE_FIELDS, PROFILE_GROUP_LABELS, profileCheckedCounter, type ProfileGroup } from "@/lib/student-profile-fields";
import { anketaFieldLabel, buildAnketaView, type AnketaView } from "@/lib/v3/case-anketa-view";

import { StatusChip } from "../../../blocks/StatusChip";
import { caseContacts } from "../../case-work-view";
import { StudentProfileFields } from "../../StudentProfileFields";
import type { PersonProfile, ProfileDraft } from "../../types";
import { NamedCard } from "../NamedCard";
import { AnketaCaseFacts, AnketaCaseFactsLoader } from "./AnketaCaseFacts";
import { AnketaEditSheet } from "./AnketaEditSheet";
import { AnketaGroup } from "./AnketaGroup";
import { AnketaReviewSheet } from "./AnketaReviewSheet";

export type CaseAnketaProps = Readonly<{
  profile: PersonProfile;
  draft: ProfileDraft;
  fieldsRequestId: string;
  fieldsReadOnly: boolean;
  documentsHref: string | null;
  routeHref: string | null;
}>;

/** Три столбца по ширине карточки (уже - два или один): студент, учёба, родители и прочее. */
const COLUMNS: readonly (readonly ProfileGroup[])[] = [["personal", "emergency"], ["education", "study_goal"], ["father", "mother"]];

function Summary({ view }: Readonly<{ view: AnketaView }>) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-3 t-body-compact text-fg-2" data-testid="v3-anketa-summary">
      <StatusChip label={view.ready ? "Проверена" : "Черновик"} tone={view.ready ? "ok" : "neutral"} />
      <span>{profileCheckedCounter(view.confirmed, view.total)}</span>
      {view.missingRequired > 0 ? <span className="text-danger">Нет обязательных: {view.missingRequired}</span> : null}
      {view.conflicts > 0 ? <span className="text-danger">Расхождений: {view.conflicts}</span> : null}
      {view.proposals > 0 ? <span className="text-fg">Предложений: {view.proposals}</span> : null}
    </div>
  );
}

/**
 * «Анкета» в «Обзоре» дела (владелец, 30.12.2026): все сведения студента видны сразу одной карточкой - разделы анкеты,
 * ответы портала и прочие сведения дела без повторов. Правка раздела - «Изменить»; источники, предложения и файлы -
 * панелью прежней формы. Права и команды прежние.
 */
export function CaseAnketa({ profile, draft, fieldsRequestId, fieldsReadOnly, documentsHref, routeHref }: CaseAnketaProps) {
  const snapshot = draft.profileFields;
  const application = draft.studentApplication;
  const contacts = caseContacts(profile, snapshot);
  const view = buildAnketaView(snapshot?.profile ? snapshot.fields : [], application,
    { mobile_phone: contacts.phone?.value, student_email: contacts.email?.value });
  const editable = Boolean(snapshot?.profile && snapshot.canReview && !fieldsReadOnly);
  const stored = new Map(snapshot?.fields.map((field) => [field.key, field.value]));
  const sections = new Map(view.sections.map((section) => [section.group, section]));
  const form = snapshot ? (
    <StudentProfileFields
      key={snapshot.studentCaseId}
      cardClass={CARD_FRAME}
      snapshot={snapshot}
      requestId={fieldsRequestId}
      applications={profile.applications.map(({ id, institution, program }) => ({ id, institution, program }))}
      readOnly={fieldsReadOnly}
      sourceVersions={draft.profileFieldSources}
      documentsHref={documentsHref}
      routeHref={routeHref}
    />
  ) : null;

  const rest = (
    <>
      {application ? (
        <section aria-labelledby="anketa-portal" className="border-t border-border py-3" data-testid="v3-anketa-answers">
          <h3 id="anketa-portal" className="t-item mb-1 text-fg">
            Из анкеты портала
            <span className="ms-2 t-caption text-fg-3">отправлено {submittedDate(application.submittedAt)}</span>
          </h3>
          <KeyFacts columns={2} facts={snapshot?.profile ? view.portalOnly
            : [...formatStudentApplicationAnswers(application.questionnaire), { label: "Почта", value: application.email }]} />
        </section>
      ) : null}
      {!snapshot && !application && !profile.qualification && !draft.person.some((fact) => fact.value) && !draft.study.some((fact) => fact.value)
        ? <p className="pb-3 t-body-compact text-fg-2">Других сведений нет.</p> : null}
      <Suspense fallback={<AnketaCaseFacts profile={profile} draft={draft} interest={null} />}>
        <AnketaCaseFactsLoader profile={profile} draft={draft} />
      </Suspense>
    </>
  );

  return (
    <NamedCard
      title="Анкета"
      id="case-anketa"
      testId="v3-case-anketa-section"
      bodyClassName="@container/anketa"
      actions={snapshot?.profile ? (
        <AnketaReviewSheet label={editable ? "Проверка и файлы" : "Источники и файлы"}>{form}</AnketaReviewSheet>
      ) : undefined}
    >
      {snapshot?.profile ? (
        <>
          <Summary view={view} />
          <div className="grid grid-cols-1 items-start gap-x-6 @2xl/anketa:grid-cols-2 @4xl/anketa:grid-cols-3">
            {COLUMNS.map((groups, index) => (
              <div key={groups[0]} className="min-w-0">
                {groups.map((group) => (
                  <AnketaGroup key={group} section={sections.get(group)!} action={editable ? (
                    <AnketaEditSheet
                      caseId={snapshot.studentCaseId}
                      revision={snapshot.profile!.revision}
                      title={PROFILE_GROUP_LABELS[group]}
                      fields={PROFILE_FIELDS.filter((field) => field.group === group).map((field) => ({
                        key: field.key, label: anketaFieldLabel(field.key), value: stored.get(field.key) ?? "",
                      }))}
                    />
                  ) : undefined} />
                ))}
                {index === COLUMNS.length - 1 ? rest : null}
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          {/* Анкеты ещё нет (прежняя «Начать анкету») или читателю поля не положены. */}
          {form ? <div className="pb-3 [&>section]:border-0 [&>section]:p-0">{form}</div> : null}
          {rest}
        </>
      )}
    </NamedCard>
  );
}
