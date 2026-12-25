import { KeyFacts, type KeyFact } from "@/components/kit/KeyFacts";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { readLeadInterestState, type LeadInterestState } from "../../LeadInterestFact";
import { caseContacts } from "../../case-work-view";
import { PersonDetailsEdit } from "../../PersonDetailsEdit";
import { StudentInfoEdit } from "../../StudentInfoEdit";
import type { PersonProfile, ProfileDraft } from "../../types";

const HEAD = "mb-2 flex items-center justify-between gap-3";

/** Нужно ли читать «Интересует»: у студента, пришедшего из лида (`profile.leadId`), как у прежней строки «Учёба и планы». */
export const interestNeeded = (profile: PersonProfile): boolean => profile.student && profile.leadId !== null;

/** Интересующее направление лида словами: не выбрано - «пока не выбрано», сбой чтения - слова, не пустота. */
function interestValue(state: LeadInterestState) {
  if (state.status === "error") return <span role="alert" className="text-fg-2">не прочитано</span>;
  return state.status === "value" ? <span>{state.direction}</span> : <span className="text-fg-3">пока не выбрано</span>;
}

/** То же чтение, что у «Сведений» лида (`readLeadInterestState`); ждёт его за своей границей `Suspense` (`AnketaNext`). */
export async function AnketaOtherFactsLoader({ profile, draft }: Readonly<{ profile: PersonProfile; draft: ProfileDraft }>) {
  return <AnketaOtherFacts profile={profile} draft={draft} interest={profile.leadId ? await readLeadInterestState(profile.leadId) : null} />;
}

/** Есть ли что показать в «Других сведениях»: человек, учёба и планы, итог квалификации (то же правило, что у прежней вкладки). */
export function otherFactsShown(profile: PersonProfile, draft: ProfileDraft): boolean {
  const person = [profile.phone, profile.email].some(Boolean) || draft.person.some((fact) => fact.value !== null);
  const study = draft.study.some((fact) => fact.value !== null) || (profile.student && profile.leadId !== null);
  return person || study || Boolean(profile.qualification) || Boolean(draft.infoEdit);
}

/**
 * «Другие сведения дела»: телефон и почта, прочие сведения о человеке, учёба и планы, итог квалификации. Данные те же, что
 * у прежней вкладки («Человек», «Учёба и планы», «Что выяснили при квалификации»); заголовки разделов - `h3`, чтобы читалка
 * видела их внутри карточки или панели.
 */
export function AnketaOtherFacts({ profile, draft, interest }: Readonly<{ profile: PersonProfile; draft: ProfileDraft; interest: LeadInterestState | null }>) {
  const edit = draft.infoEdit;
  // Те же значения, что у «Контактов» в «Сведениях»: без открытого лида телефон и почта записаны в анкете.
  const shown = edit ? caseContacts(profile, draft.profileFields) : null;
  const contacts: KeyFact[] = [{ label: "Телефон", value: shown?.phone?.value ?? profile.phone }, { label: "Почта", value: shown?.email?.value ?? profile.email }];
  // С правом правки контакты стоят своим разделом: их пишет другая команда (имя, телефон, почта - 457).
  const person: KeyFact[] = edit ? [...draft.person] : [...contacts, ...draft.person];
  const study: KeyFact[] = [
    ...(interest ? [{ label: "Интересует", value: interestValue(interest) }] : []),
    ...draft.study,
  ];
  const hasPerson = Boolean(edit) || person.some((fact) => fact.value);
  const hasStudy = Boolean(edit) || study.some((fact) => fact.value);
  return (
    <div className="grid grid-cols-1 gap-5" data-testid="v3-anketa-other">
      {edit ? (
        <section aria-labelledby="anketa-contacts">
          <div className={HEAD}><h3 id="anketa-contacts" className="t-item text-fg">Имя и контакты</h3>
            <PersonDetailsEdit subject="case" id={edit.caseId} className={cn(buttonVariants({ variant: "ghost" }), "px-3")} /></div>
          <KeyFacts facts={contacts} columns={2} />
        </section>
      ) : null}
      {hasPerson ? (
        <section aria-labelledby="anketa-person">
          <div className={HEAD}><h3 id="anketa-person" className="t-item text-fg">Человек</h3>
            {edit ? <StudentInfoEdit caseId={edit.caseId} revision={edit.revision} title="Человек" fields={edit.person} /> : null}</div>
          <KeyFacts facts={person} columns={2} />
        </section>
      ) : null}
      {hasStudy ? (
        <section aria-labelledby="anketa-study">
          <div className={HEAD}><h3 id="anketa-study" className="t-item text-fg">Учёба и планы</h3>
            {edit ? <StudentInfoEdit caseId={edit.caseId} revision={edit.revision} title="Учёба и планы" fields={edit.study} /> : null}</div>
          <KeyFacts facts={study} columns={2} />
        </section>
      ) : null}
      {profile.qualification ? (
        <section aria-labelledby="anketa-qualification">
          <h3 id="anketa-qualification" className="mb-2 t-item text-fg">Что выяснили при квалификации</h3>
          <p className="whitespace-pre-wrap break-words t-body-compact text-fg">{profile.qualification}</p>
        </section>
      ) : null}
    </div>
  );
}
