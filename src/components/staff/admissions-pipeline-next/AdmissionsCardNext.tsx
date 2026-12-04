import Link from "next/link";
import { useDraggable } from "@dnd-kit/core";
import type { SyntheticEvent } from "react";

import { StatusBadge } from "@/components/kit";
import { AdmissionsCardMenu } from "@/components/staff/admissions-board/AdmissionsCardMenu";
import type { MoveTarget } from "@/components/staff/admissions-board/board-model";
import { Initials } from "@/components/staff/blocks/Initials";
import { BOARD_CARD_CLASS } from "@/components/staff/board/Board";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { cn } from "@/lib/utils";
import { stageLabel } from "@/lib/admissions-pipeline-steps";
import type { AdmissionsPipelineRow, AdmissionsPipelineStage, AdmissionsPipelineTab } from "@/lib/platform-admissions-pipeline-contract";
import { admissionsBoardCaseHref } from "@/lib/v3/admissions-board-return";
import { caseChatAwaitState, caseCountry } from "@/lib/v3/wording";

/**
 * Меню «⋯» лежит внутри карточки, а перетаскивание слушает вся карточка: нажатие на пункт меню с лёгким сдвигом (щелчок по трекпаду) не должно
 * брать дело — пункт не сработал бы, а меню осталось бы открытым. Сам «⋯» остаётся нажатием, как имя: сдвиг на 6 px — уже перетаскивание.
 */
const keepPressInMenu = (event: SyntheticEvent) => {
  if (event.target instanceof Element && event.target.closest("[popover]")) event.stopPropagation();
};

/**
 * Содержимое карточки дела: имя ведёт в дело (ссылка растянута на всю карточку), вторая строка — страна · университет,
 * набор — нейтральный чип («Осень 2027»), когда он известен, затем круг куратора (когда кураторов несколько)
 * и состояния словом (просрочено, нужен ответ — ссылка на переписку, ждёт принятия). Одно и то же в доске и в «поднятой»
 * карточке перетаскивания. Куратор — коротким именем («Умут М.»), круг с буквами только украшает; дело открывается на вкладке этапа
 * (`admissionsBoardCaseHref`) с возвратом на доску в то же состояние (`returnTo`).
 */
/**
 * Точка этапа дела (04.12.2026, цвет этапа): обычно совпадает с колонкой и только повторяет её цвет. Когда доска направления
 * сводит несколько этапов в одну колонку (`columnFor`), точка говорит настоящий этап — тогда у неё подсказка и слово для читалки.
 */
function StageDot({ stage, direction, column }: Readonly<{ stage: AdmissionsPipelineStage; direction: string | null; column: AdmissionsPipelineStage | null }>) {
  const label = column !== null && column !== stage ? stageLabel(stage, direction) : null;
  return (
    <span data-stage-tone={stage} data-testid="v3-admissions-card-stage" className="me-1.5 inline-flex h-(--type-item-leading) items-center align-top" title={label ?? undefined}>
      <span aria-hidden="true" className="v3-stage-dot" />
      {label ? <span className="sr-only">Этап: {label}.</span> : null}
    </span>
  );
}

export function AdmissionsCardBody({ row, showCurator, returnTo, direction = null, column = null }: Readonly<{
  row: AdmissionsPipelineRow;
  showCurator: boolean;
  returnTo: string;
  direction?: string | null;
  /** Колонка, в которой лежит карточка; `null` — поднятая карточка перетаскивания. */
  column?: AdmissionsPipelineStage | null;
}>) {
  const secondLine = [caseCountry(row.targetCountry), row.primaryInstitutionName].filter((value): value is string => Boolean(value)).join(" · ");
  const curator = showCurator ? row.currentCuratorDisplayName : null;
  const replyWord = caseChatAwaitState("needs_reply")?.toLocaleLowerCase("ru-RU") ?? "";
  const marks = [
    row.intakeLabel ? (
      <span key="intake" data-testid="v3-admissions-card-intake" className="inline-flex max-w-full min-w-0" title={`Набор: ${row.intakeLabel}`}>
        <StatusBadge label={row.intakeLabel} tone="neutral" className="max-w-full min-w-0 shrink truncate" />
      </span>
    ) : null,
    row.overdue ? <StatusBadge key="overdue" label="просрочено" tone="danger" /> : null,
    row.needsReply ? (
      <Link key="reply" href={`/messages?case=${row.studentCaseId}`} prefetch={false} draggable={false} className="v3-chip-link relative inline-flex">
        <StatusBadge label={replyWord} tone="warn" className="underline decoration-1 underline-offset-2" />
      </Link>
    ) : null,
    row.awaitingAck ? <StatusBadge key="ack" label="ждёт принятия" tone="warn" /> : null,
  ].filter((mark) => mark !== null);
  return (
    <>
      <p className="flex min-w-0 pe-10">
        <StageDot stage={row.pipelineStage} direction={direction} column={column} />
        <Link href={admissionsBoardCaseHref(row, returnTo)} prefetch={false} draggable={false} title={row.studentDisplayName}
          className="t-item line-clamp-2 block min-w-0 break-words text-fg after:absolute after:inset-0 after:rounded-ctl hover:underline hover:underline-offset-4">
          {row.studentDisplayName}
        </Link>
      </p>
      {secondLine ? (
        <p className="t-meta min-w-0 truncate pe-8 text-fg-2" title={secondLine}>{secondLine}</p>
      ) : null}
      {curator ? (
        <p className="t-meta flex min-w-0 items-center gap-1.5 text-fg-2" title={curator} data-testid="v3-admissions-card-curator">
          <Initials name={curator} size="sm" decorative />
          <span className="min-w-0 truncate">{shortPersonName(curator)}</span>
        </p>
      ) : null}
      {marks.length > 0 ? <p className="flex min-w-0 max-w-full flex-wrap gap-1 py-px">{marks}</p> : null}
    </>
  );
}

/**
 * Карточка дела на доске поступления нового вида. Двигается перетаскиванием мышью и пальцем (`@dnd-kit/core`, без перестановки
 * внутри колонки: порядок задаёт сервер) и всегда — меню «⋯ → Переместить в…» (клавиатура и телефон, как у прежней доски). На мыши «⋯» видно
 * при наведении на карточку и при фокусе внутри неё (`.v3-card-menu`, staff.css), на экране касания — всегда.
 */
export function AdmissionsCardNext({ row, tab, direction, column, showCurator, returnTo, onMove }: Readonly<{
  row: AdmissionsPipelineRow;
  tab: AdmissionsPipelineTab;
  /** Направление доски (фильтр «Страна»): её шаги в меню «Переместить в…». */
  direction: string | null;
  /** Колонка (этап доски), в которой лежит карточка: точка этапа называет этап, только когда он другой. */
  column: AdmissionsPipelineStage;
  showCurator: boolean;
  returnTo: string;
  onMove: (target: MoveTarget) => void;
}>) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: row.studentCaseId, data: { name: row.studentDisplayName } });
  return (
    <article ref={setNodeRef} {...listeners} data-testid="v3-admissions-pipeline-card" data-student-case-id={row.studentCaseId}
      className={cn(BOARD_CARD_CLASS, "cursor-grab touch-manipulation active:cursor-grabbing", isDragging && "opacity-40")}>
      <AdmissionsCardBody row={row} showCurator={showCurator} returnTo={returnTo} direction={direction} column={column} />
      <div className="v3-card-menu absolute end-0.5 top-0.5" onMouseDown={keepPressInMenu} onTouchStart={keepPressInMenu}>
        <AdmissionsCardMenu row={row} tab={tab} direction={direction} onMove={onMove} />
      </div>
    </article>
  );
}
