import Link from "next/link";
import type { ReactNode } from "react";

import { aiConsentChip } from "@/lib/ai-agents/consent";
import { admissionsPipelineDirectionOfCountry, stageLabel } from "@/lib/admissions-pipeline-steps";
import { cabinetWords } from "@/lib/v3/cabinet-wording";

import type { CaseClosure } from "@/lib/platform-closure-contract";

import { StageTrack } from "../blocks/StageTrack";
import { Pill, type PillTone } from "../Pill";
import { ClosedLine } from "../closure/Closure";
import type { NextStepAccess } from "../students/students-queue-view";
import { AgentProposals } from "./AgentProposals";
import { AssignCaseCuratorForm } from "./AssignCaseCuratorForm";
import { CaseNextStep } from "./CaseNextStep";
import { CASE_HEADER_ID, type CaseWorkRead } from "./case-work-view";

/** Факт шапки: подпись данных над значением; соседей разделяет волосяная линия (как у Lead 360). */
function Fact({ term, wide = false, children }: Readonly<{ term: string; wide?: boolean; children: ReactNode }>) {
  return (
    <div className={`min-w-0 border-border py-2 sm:border-s sm:px-4 sm:first:border-s-0 sm:first:ps-0 ${wide ? "sm:min-w-[16rem] sm:flex-1" : ""}`}>
      <dt className="t-caption text-fg-2">{term}</dt>
      <dd className="mt-0.5 min-w-0 t-body-compact text-fg">{children}</dd>
    </div>
  );
}

export type CaseHeaderInput = Readonly<{
  studentCaseId: string;
  state: "pending" | "active" | "closed";
  /** Шаг из самого дела — когда строки очереди нет. */
  fallbackStep: string | null;
  financeStop: string | null;
  work: CaseWorkRead;
  stepAccess: NextStepAccess;
  stepRequestId: string;
  /** Назначение куратора делу, которое его ждёт (`case.curator.assign`, решение B 248). */
  coverage: boolean;
  curators: readonly Readonly<{ membershipId: string; displayName: string }>[];
  assignCuratorRequestId: string;
  /** Закрытие дела (246): исход, дата и «Вернуть в работу»; null — не прочитано. */
  closure?: CaseClosure | null;
  /** У заголовка стоит красная «Принять дело»: «ждёт принятия» она говорит сама, второй раз под ней это слово не нужно. */
  acceptShown?: boolean;
  /**
   * Значок «Кабинет» (03.12.2026): состояние кабинета студента словом на любой вкладке; ведёт к карточке «Кабинет студента»
   * на «Обзоре». null — состояние не читается этим сотрудником (читают Admin и куратор этого дела), значка нет.
   */
  cabinet?: Readonly<{ word: string; tone: PillTone; href: string }> | null;
  /** «Новый вид»: шапка лежит внутри карточки сводки, поэтому своих линий сверху и снизу у ряда нет. */
  bare?: boolean;
}>;

/**
 * Шапка Student 360 (Э4, 27.09.2026) под именем (h1 страницы), на каждой
 * вкладке, как у Lead 360: «Этап» — дорожка этапа со словом этапа «Воронки
 * поступления»; «Что дальше» — шаг и срок с «Изменить»
 * (редактор «Быстрого просмотра» #1059); «Состояние» — закрытое дело,
 * «Ожидает начала», «ждёт принятия». Этап и срок берутся из строки очереди
 * 241 — без неё этапа нет, а не «Новые» по умолчанию. Направление, куратор и
 * остальные факты — в «Сведениях» «Обзора». Делу, которое ждёт куратора, тот,
 * кто назначает кураторов, назначает его здесь же прежней формой.
 */
export function CaseHeader(input: CaseHeaderInput) {
  const { work } = input;
  const row = work.row;
  const stage = row ? stageLabel(row.pipelineStage) : null;
  // Дорожка — шаги доски направления дела (файлы `src/content/pipelines/admissions`): у Китая шесть.
  const direction = row ? admissionsPipelineDirectionOfCountry(row.targetCountry) : null;
  const awaiting = (row?.attentionFlags.includes("awaiting_ack") ?? false) && input.acceptShown !== true;
  const closed = input.state === "closed" && input.closure?.state === "closed" ? input.closure : null;
  // Согласие студента на ИИ-помощников (миграция 320): в шапке только предупреждение «не разрешено»; «разрешено» и
  // «не спрашивали» шапку не занимают - те же слова стоят в «Сведениях» («ИИ-помощники»), 06.11.2026.
  const chip = work.aiConsent ? aiConsentChip(work.aiConsent) : null;
  const consent = chip && chip.tone === "warn" ? chip : null;
  const stateWords = [
    input.state === "closed" && !closed ? "Дело закрыто" : null,
    input.state === "pending" ? "Ожидает начала" : null,
  ].filter((word): word is string => word !== null);
  return (
    // Имя области — не «Сведения»: так называется колонка фактов «Обзора» (две похожие области для читалки).
    // `#case-header` — цель событий шага и состояния в ленте.
    <section id={CASE_HEADER_ID} className="flex scroll-mt-4 flex-col gap-3" data-testid="v3-case-header" aria-label="Этап и следующий шаг">
      <dl className={input.bare ? "grid grid-cols-1 sm:flex sm:flex-wrap" : "grid grid-cols-1 border-y border-border sm:flex sm:flex-wrap"}>
        {stage && row ? <Fact term="Этап"><StageTrack kind="admissions" current={row.pipelineStage} direction={direction} closed={input.state === "closed"} /></Fact> : null}
        <Fact term="Что дальше" wide>
          <CaseNextStep row={row} fallbackStep={input.fallbackStep} access={input.stepAccess}
            openTasks={work.tasks.kind === "ready" ? work.tasks.tasks : []}
            today={work.today} nowIso={work.nowIso} requestId={input.stepRequestId}
            agent={work.agent && row ? {
              suggestion: work.agent.suggestion, suggestionUnread: work.agent.suggestionRead === "unavailable", studentCaseId: input.studentCaseId, requestId: work.agent.nextStepRequestId,
            } : null} />
        </Fact>
        {closed ? (
          <Fact term="Состояние" wide>
            <ClosedLine kind="case" subjectId={input.studentCaseId} expectedVersion={closed.admissionsVersion}
              reasonKey={closed.outcome} note={closed.note} closedAt={closed.closedAt}
              canReopen={closed.canChange} />
          </Fact>
        ) : stateWords.length || awaiting ? (
          <Fact term="Состояние">
            {stateWords.join(" · ")}
            {awaiting ? <span className="block font-medium text-warn">ждёт принятия</span> : null}
          </Fact>
        ) : null}
        {input.cabinet ? (
          <Fact term={cabinetWords.headerTerm}>
            <Link href={input.cabinet.href} className="inline-flex min-h-11 items-center" data-testid="v3-case-cabinet-badge">
              <Pill tone={input.cabinet.tone}>{input.cabinet.word}</Pill>
            </Link>
          </Fact>
        ) : null}
      </dl>
      {work.agent && work.agent.proposalsRead !== "forbidden" ? (
        <AgentProposals studentCaseId={input.studentCaseId} proposals={work.agent.proposals} unread={work.agent.proposalsRead === "unavailable"}
          today={work.today} editable={work.agent.proposalsEditable} />
      ) : null}
      {input.financeStop || work.deletionRequested || consent ? (
        <p className="flex flex-wrap items-center gap-2">
          {input.financeStop ? <Pill tone="danger">финансовый стоп</Pill> : null}
          {work.deletionRequested ? <Pill tone="warn">запросил удаление аккаунта</Pill> : null}
          {consent ? (
            <Pill tone={consent.tone}>
              <span title={consent.title} data-testid="v3-case-ai-consent">{consent.label}</span>
            </Pill>
          ) : null}
        </p>
      ) : null}
      {input.coverage && work.needsCurator ? (
        <div className={input.bare ? undefined : "border-b border-border pb-3"}>
          <AssignCaseCuratorForm studentCaseId={input.studentCaseId} curators={input.curators} requestId={input.assignCuratorRequestId} />
        </div>
      ) : null}
    </section>
  );
}
