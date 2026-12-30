import { Suspense } from "react";

import { KeyFacts } from "@/components/kit/KeyFacts";
import { formatStudentApplicationAnswers, submittedDate } from "@/lib/student-application-presentation";

import type { PersonProfile, ProfileDraft } from "../../types";
import { NamedCard } from "../NamedCard";
import { AnketaOtherFacts, AnketaOtherFactsLoader, interestNeeded, otherFactsShown } from "./AnketaOtherFacts";

type Props = Readonly<{ profile: PersonProfile; draft: ProfileDraft }>;

/**
 * Вкладка «Анкета» лида в «Новом виде»: «Заполнено студентом» (ответы анкеты платформы, «требуют проверки» - за «?») и
 * «Сведения о лиде». У дела студента вкладки нет: всё стоит карточкой «Анкета» в «Обзоре» (`next/anketa/CaseAnketa`,
 * 30.12.2026).
 */
export function AnketaNext({ profile, draft }: Props) {
  const application = draft.studentApplication;
  const other = otherFactsShown(profile, draft);
  // «Интересует» читается отдельно: пока оно читается, на месте строка о загрузке, остальная вкладка рисуется сразу.
  const otherFacts = interestNeeded(profile)
    ? <Suspense fallback={<p role="status" className="t-body-compact text-fg-3">Загружаем…</p>}><AnketaOtherFactsLoader profile={profile} draft={draft} /></Suspense>
    : <AnketaOtherFacts profile={profile} draft={draft} interest={null} />;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4" data-testid="v3-anketa">
      {application ? (
        <NamedCard
          title="Заполнено студентом"
          testId="v3-anketa-answers"
          help="Сведения требуют проверки: сверьте их с документами."
          bodyClassName="grid grid-cols-1 gap-3"
        >
          <p className="t-meta text-fg-3" data-testid="v3-anketa-submitted">Отправлено {submittedDate(application.submittedAt)}</p>
          <KeyFacts columns={2} facts={[...formatStudentApplicationAnswers(application.questionnaire), { label: "Почта", value: application.email }]} />
        </NamedCard>
      ) : null}
      {other ? (
        <NamedCard title={profile.student ? "Сведения дела" : "Сведения о лиде"} testId="v3-anketa-other-card">{otherFacts}</NamedCard>
      ) : null}
      {!other && !application ? <p className="t-body-compact text-fg-2">Других сведений нет.</p> : null}
    </div>
  );
}
