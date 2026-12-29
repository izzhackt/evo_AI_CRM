import { KeyFacts, type KeyFact } from "@/components/kit/KeyFacts";
import { anketaSame } from "@/lib/v3/case-anketa-view";

import { DIRECTION_LABELS } from "../../admissions-view";
import { readLeadInterestState, type LeadInterestState } from "../../LeadInterestFact";
import { StudentInfoEdit } from "../../StudentInfoEdit";
import type { Fact, PersonProfile, ProfileDraft } from "../../types";

/**
 * То, чего в анкете нет или что расходится с ней: факты дела без повторов. Одинаковое с анкетой и направление дела из
 * «Сведений» справа не повторяются. Телефон и почта стоят в «Сведениях» (там же их «Изменить»).
 */
export function anketaCaseFacts(facts: readonly Fact[], draft: Pick<ProfileDraft, "profileFields" | "admissions">): KeyFact[] {
  const stored = new Map(draft.profileFields?.fields.map((field) => [field.key, field.value]));
  const direction = draft.admissions?.direction ? DIRECTION_LABELS[draft.admissions.direction] : null;
  return facts.filter(({ field, value }) => {
    if (!value) return false;
    if (!field) return true;
    const own = stored.get(field);
    if (own && anketaSame(field, own, value)) return false;
    return !(field === "desired_country_of_study" && direction && anketaSame(field, direction, value));
  });
}

type Props = Readonly<{ profile: PersonProfile; draft: ProfileDraft }>;

/** «Интересует» читается отдельно; пока читается, остальные факты уже на месте (`CaseAnketa`). */
export async function AnketaCaseFactsLoader({ profile, draft }: Props) {
  return <AnketaCaseFacts profile={profile} draft={draft} interest={profile.leadId ? await readLeadInterestState(profile.leadId) : null} />;
}

export function AnketaCaseFacts({ profile, draft, interest }: Props & Readonly<{ interest: LeadInterestState | null }>) {
  const edit = draft.infoEdit;
  const person = anketaCaseFacts(draft.person, draft);
  const study = anketaCaseFacts(draft.study, draft);
  if (interest?.status === "value") study.unshift({ label: "Интересует", value: interest.direction });
  if (interest?.status === "error") study.unshift({ label: "Интересует", value: <span role="alert" className="text-fg-2">не прочитано</span> });
  const facts = [...person, ...study];
  if (facts.length === 0 && !edit && !profile.qualification) return null;
  return (
    <section aria-labelledby="anketa-case" className="border-t border-border py-3" data-testid="v3-anketa-other">
      <h3 id="anketa-case" className="t-item text-fg">Ещё по делу</h3>
      {edit ? (
        <div className="-ms-3 flex flex-wrap">
          <StudentInfoEdit caseId={edit.caseId} revision={edit.revision} title="Человек" text="Человек" fields={edit.person} />
          <StudentInfoEdit caseId={edit.caseId} revision={edit.revision} title="Учёба и планы" text="Учёба и планы" fields={edit.study} />
        </div>
      ) : null}
      <KeyFacts facts={facts} columns={2} />
      {profile.qualification ? (
        <>
          <h4 className="mt-2 t-caption text-fg-3">Что выяснили при квалификации</h4>
          <p className="whitespace-pre-wrap break-words t-body-compact text-fg">{profile.qualification}</p>
        </>
      ) : null}
    </section>
  );
}
