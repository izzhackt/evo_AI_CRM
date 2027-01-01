/**
 * Строки «Истории» дела, которым нужны коды из журнала: перенос по доске (из какого этапа в какой) и закрытие дела с
 * итогом. null — сказать нечего, тогда остаётся обычная подпись действия (`journalEventText`). Подписи этапов берутся из
 * файлов досок, итог — из общего словаря: второго набора слов здесь нет.
 */
import { stageLabel } from "../admissions-pipeline-steps.ts";
import type { CaseClosureDetail, CaseStageChange } from "../platform-case-event-detail.ts";
import { caseCloseOutcome } from "./wording.ts";

/** `boardDirection` — доска дела: этап называется так же, как колонка, в которой стоит карточка. */
export function caseStageChangeLine(change: CaseStageChange, boardDirection?: string | null): string | null {
  const to = stageLabel(change.to, boardDirection);
  // Слова меню карточки доски: «Убрать из воронки» и «Вернуть в воронку».
  if (change.hiddenAfter && !change.hiddenBefore) return "Дело убрано из воронки";
  if (change.hiddenBefore && !change.hiddenAfter) return to ? `Дело возвращено в воронку: ${to}` : "Дело возвращено в воронку";
  if (!to) return null;
  const from = stageLabel(change.from, boardDirection);
  return from && from !== to ? `Этап: ${from} → ${to}` : `Этап: ${to}`;
}

export function caseClosureLine(closure: CaseClosureDetail): string | null {
  if (closure.state !== "closed") return null;
  const outcome = caseCloseOutcome(closure.outcome);
  return outcome ? `Дело закрыто: ${outcome}` : "Дело закрыто";
}

export function caseEventDetailLine(
  event: Readonly<{ stageChange?: CaseStageChange; closure?: CaseClosureDetail }>,
  boardDirection?: string | null,
): string | null {
  if (event.stageChange) return caseStageChangeLine(event.stageChange, boardDirection);
  return event.closure ? caseClosureLine(event.closure) : null;
}
