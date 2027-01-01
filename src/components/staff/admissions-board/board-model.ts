import type { BoardServerPosition } from "@/components/staff/board/board-undo";
import type { MoveCasePipelineActionStatus } from "@/lib/platform-admissions-pipeline-actions";
import type { ADMISSIONS_COMPLETED_COLUMN, AdmissionsPipelineRow, AdmissionsPipelineStage } from "@/lib/platform-admissions-pipeline-contract";
import { boardStageLabel } from "@/lib/admissions-pipeline-steps";

/**
 * Слова, типы и чистые помощники доски поступления — общие у прежнего и нового вида (`useAdmissionsBoard`). Вынесены из
 * `AdmissionsPipelineBoard.tsx` без изменений.
 */

/** Full sentences only — a saved stage move is silent; removal reports below. */
export const MESSAGES: Record<Exclude<MoveCasePipelineActionStatus, "saved"> | "no_response", string> = {
  invalid: "Не удалось подготовить перемещение.",
  // Уровень 1 (03.12.2026): действие перемещения отказывает в шаге, которого нет на доске направления дела.
  not_on_board: "Этого этапа нет на доске направления дела.",
  forbidden: "У вашей роли нет прав на это перемещение.",
  request_conflict: "Это уже отправлялось. Попробуйте ещё раз.",
  // 251: «Отменить» и «Вернуть в воронку» идут с версией — дело переместили после нашего перемещения.
  moved: "Дело уже переместили — отмена не выполнена.",
  unavailable: "Не удалось подтвердить перемещение. Обновите страницу и проверьте этап.",
  no_response: "Ответ сервера не получен. Перемещение не подтверждено — обновите страницу.",
};

/** A lost response is not a confirmed move: the card reverts like any refusal. */
export const NO_RESPONSE = { status: "no_response" } as const;

/**
 * Колонки доски: этапы и «Успешно завершённые» (26.12.2026) — не этап дела, а дела, закрытые «Поступил»; перетаскивание
 * в неё и пункт меню открывают «Завершить дело».
 */
export type AdmissionsBoardColumn = AdmissionsPipelineStage | typeof ADMISSIONS_COMPLETED_COLUMN;
export type CompletedColumnData = Readonly<{
  label: string;
  rows: readonly AdmissionsPipelineRow[];
  /** Список не прочитался: колонка есть и говорит об этом. */
  unavailable: boolean;
  truncated: boolean;
  /** Показывать ли пункт меню карточки; перетаскивание без права получает отказ с объяснением. */
  canComplete: boolean;
}>;

export type MoveTarget =
  | Readonly<{ remove: true }>
  | Readonly<{ remove?: false; stage: AdmissionsPipelineStage }>;

/**
 * Removal is a hide, not a delete (187: `pipeline_hidden_at`, the case stays in
 * «Студенты»). «Вернуть в воронку» is the same move command with the previous
 * stage, which clears the hide server-side — no new server semantics. Since
 * 251 it carries the version of the removal receipt: someone else's later move
 * of the case is never overwritten.
 */
export type RemovalNotice = Readonly<{
  row: AdmissionsPipelineRow;
  phase: "removing" | "removed" | "restoring" | "restored";
  /** Version from the removal receipt (251); null — a receipt without one. */
  version?: number | null;
}>;

/** How the move was made: the menu is the keyboard and phone path — «Отменить» takes focus. */
export type MoveVia = "menu" | "drag";

/**
 * Строка ошибки доски — одна на событие: причина и где дело сейчас (отказ
 * `moved`, 251). Доска одна (15.12.2026), поэтому ссылки «в другой раздел» нет.
 */
export type BoardError = Readonly<{ message: string; where?: string | null }>;

/** Где дело сейчас по ответу сервера — словами (колонка доски `direction`), в той же строке, что отказ. */
export function whereNow(name: string, position: BoardServerPosition | null, direction?: string | null): string | null {
  if (!position) return null;
  return position.hidden
    ? `Сейчас дело «${name}» убрано из воронки.`
    : `Сейчас дело «${name}» — в «${boardStageLabel(position.stage, direction)}».`;
}

/** Отказ доски до запроса: этапа нет на доске направления самого дела. */
export function notOnBoardMessage(word: string | null): string {
  return word ? `Этапа «${word}» нет на доске направления этого дела.` : MESSAGES.not_on_board;
}

export function removalMessage({ row, phase }: RemovalNotice): string {
  const name = row.studentDisplayName;
  switch (phase) {
    case "removing":
      return `Убираем дело «${name}» из воронки…`;
    case "removed":
      return `Дело «${name}» убрано из воронки.`;
    case "restoring":
      return `Возвращаем дело «${name}» в воронку…`;
    case "restored":
      return `Дело «${name}» снова в воронке.`;
  }
}
