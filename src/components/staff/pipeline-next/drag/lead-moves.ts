import type { PlatformSalesWorkflowActionState } from "@/lib/platform-sales-actions";
import type { PlatformSalesStage } from "@/lib/platform-sales-contract";
import { isSalesUnsorted, SALES_STAGE_TITLE } from "@/lib/sales-pipeline-steps";
import type { UnsortedMoveState } from "@/lib/sales-unsorted-actions";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";

/**
 * Перемещение карточек на доске продаж — правила без React (владелец 28.12.2026). Карточка встаёт в новую колонку сразу, а правду
 * говорит сервер: после отказа она там, где была, а перечитанный лид с версией не ниже квитанции показывается как прочитан.
 */
export type LeadMove = Readonly<{
  to: PlatformSalesStage;
  /** Версия лида из квитанции; `null` — сервер ещё не ответил. */
  version: string | null;
}>;
export type LeadMoves = ReadonlyMap<string, LeadMove>;
/** Куда клали карточки за это посещение доски, последние первыми: они стоят вверху своей колонки, а не за «Показать ещё». */
export type RecentDrops = readonly Readonly<{ leadId: string; to: PlatformSalesStage }>[];

export function recentWith(recent: RecentDrops, leadId: string, to: PlatformSalesStage): RecentDrops {
  return [{ leadId, to }, ...recent.filter((drop) => drop.leadId !== leadId)];
}

function placed(lead: PipelineLead, move: LeadMove | undefined): PipelineLead {
  if (!move) return lead;
  if (move.version === null) return { ...lead, stageKey: move.to };
  if (BigInt(lead.workflow.workflowVersion) >= BigInt(move.version)) return lead;
  return { ...lead, stageKey: move.to, workflow: { ...lead.workflow, stageKey: move.to, workflowVersion: move.version } };
}

/** Лиды так, как их видно на доске: прочитанные сервером плюс перемещения, о которых это чтение ещё не знает. */
export function placeLeads(leads: readonly PipelineLead[], moves: LeadMoves, recent: RecentDrops): readonly PipelineLead[] {
  if (moves.size === 0 && recent.length === 0) return leads;
  const shown = leads.map((lead) => placed(lead, moves.get(lead.id)));
  const rank = new Map(recent.map((drop, index) => [`${drop.leadId} ${drop.to}`, index]));
  const rankOf = (lead: PipelineLead) => rank.get(`${lead.id} ${lead.stageKey}`);
  const top = shown.filter((lead) => rankOf(lead) !== undefined).sort((a, b) => rankOf(a)! - rankOf(b)!);
  return [...top, ...shown.filter((lead) => rankOf(lead) === undefined)];
}

/**
 * Почему карточку нельзя переставить, ещё до запроса. Этап лида, который никому не дали, не выбирают и в карточке: сначала его
 * кто-то берёт (решение владельца 28.12.2026).
 */
export function moveBlocked(lead: PipelineLead, name: string): string | null {
  return isSalesUnsorted(lead.workflow.stageKey, lead.workflow.currentOwnerMembershipId)
    ? `Лид «${name}» пока никто не ведёт. Откройте его карточку, выберите «Ведёт», потом меняйте этап.` : null;
}

const REFUSED: Readonly<Record<Exclude<PlatformSalesWorkflowActionState["status"], "idle" | "saved">, string>> = {
  stale: "его только что изменил кто-то другой. Доска обновлена: проверьте, где лид сейчас.",
  forbidden: "у вас нет права менять этап этого лида, или лид уже закрыт.",
  invalid: "сервер не принял этот этап. Откройте карточку лида и проверьте этап и следующее действие.",
  request_conflict: "запрос уже отправлялся. Доска обновлена: проверьте, где лид сейчас.",
  unavailable: "сервер не подтвердил сохранение. Доска обновлена: проверьте, где лид сейчас.",
};

/** Отказ сервера словами; `null` — ответа не было вовсе (связь). */
export function moveRefusal(name: string, status: PlatformSalesWorkflowActionState["status"] | null): string {
  if (status === null) return `Нет ответа сервера, неизвестно, перемещён ли лид «${name}». Обновите страницу и проверьте.`;
  return `Лид «${name}» не перемещён: ${status === "idle" || status === "saved" ? REFUSED.unavailable : REFUSED[status]}`;
}

/** Итог «взять из «Неразобранного» и поставить на этап»; `null` — всё получилось. */
export function takeRefusal(name: string, status: UnsortedMoveState["status"] | null): string | null {
  if (status === "taken" || status === "moved") return null;
  if (status === "taken_only") {
    return `Лид «${name}» теперь ваш, но этап не изменился: он в «${SALES_STAGE_TITLE.new}». Перетащите его ещё раз.`;
  }
  if (status === "gone") return `Лида «${name}» уже взял другой сотрудник.`;
  if (status === "forbidden") return `У вашей роли нет права взять лид «${name}».`;
  return `Нет ответа. Обновите страницу и проверьте, взят ли лид «${name}».`;
}
