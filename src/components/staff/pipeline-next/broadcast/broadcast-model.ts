import type { FunnelBroadcast, FunnelBroadcastState } from "../../../../lib/v3/funnel-broadcast-contract.ts";

/**
 * Чистые помощники рассылки из «Воронки продаж» (без React и сервера): выбор людей на доске, что пишет выбор, сколько дней уйдёт
 * отправка. Выбор держит людей целиком (имя и этап), а не только id: фильтр доски меняет список лидов, а выбранные остаются.
 */

export type PickedLead = Readonly<{ id: string; name: string; stageKey: string }>;

export type Selection = Readonly<{
  picked: ReadonlyMap<string, PickedLead>;
  /** Кому не уйдёт из колонок, отмеченных галочкой целиком. id лида → этап и почему: ждёт ответа или не писал. */
  skipped: ReadonlyMap<string, Readonly<{ stageKey: string; waiting: boolean }>>;
}>;

export const EMPTY_SELECTION: Selection = { picked: new Map(), skipped: new Map() };

/** Галочка колонки: `empty` — некого выбрать. */
export type ColumnPickState = "empty" | "none" | "some" | "all";

export function columnPickState(leads: readonly Readonly<{ id: string }>[], eligible: ReadonlySet<string>, selection: Selection): ColumnPickState {
  const able = leads.filter((lead) => eligible.has(lead.id));
  if (able.length === 0) return "empty";
  const picked = able.filter((lead) => selection.picked.has(lead.id)).length;
  return picked === 0 ? "none" : picked === able.length ? "all" : "some";
}

export function toggleLead(selection: Selection, lead: PickedLead): Selection {
  const picked = new Map(selection.picked);
  if (!picked.delete(lead.id)) picked.set(lead.id, lead);
  return { picked, skipped: selection.skipped };
}

/** «×» у имени в панели: убрать одного человека. */
export function removeLead(selection: Selection, leadId: string): Selection {
  const picked = new Map(selection.picked);
  return picked.delete(leadId) ? { picked, skipped: selection.skipped } : selection;
}

const NOBODY: ReadonlySet<string> = new Set();

/** Все, кому можно, уже выбраны — колонка снимается; иначе выбираются все, кому можно. */
export function toggleColumn(selection: Selection, leads: readonly PickedLead[], eligible: ReadonlySet<string>,
  waiting: ReadonlySet<string> = NOBODY): Selection {
  const clear = columnPickState(leads, eligible, selection) === "all";
  const picked = new Map(selection.picked);
  const skipped = new Map(selection.skipped);
  for (const lead of leads) {
    if (clear) {
      picked.delete(lead.id);
      skipped.delete(lead.id);
    } else if (eligible.has(lead.id)) picked.set(lead.id, lead);
    else skipped.set(lead.id, { stageKey: lead.stageKey, waiting: waiting.has(lead.id) });
  }
  return { picked, skipped };
}

/** Кому не уйдёт, по причинам — только по колонкам, где кто-то ещё выбран. */
export function skippedCounts(selection: Selection): Readonly<{ waiting: number; silent: number }> {
  const stages = new Set([...selection.picked.values()].map((lead) => lead.stageKey));
  const left = [...selection.skipped.values()].filter((lead) => stages.has(lead.stageKey));
  const waiting = left.filter((lead) => lead.waiting).length;
  return { waiting, silent: left.length - waiting };
}

/** «По колонкам»: порядок этапов доски, только непустые. */
export function pickedByStage(selection: Selection, stages: readonly Readonly<{ key: string; title: string }>[]) {
  return stages.flatMap((stage) => {
    const count = [...selection.picked.values()].filter((lead) => lead.stageKey === stage.key).length;
    return count ? [{ title: stage.title, count }] : [];
  });
}

/** Сколько дней уйдёт на `count` сообщений при `dailyLimit` в день; из сегодняшнего лимита `sentToday` уже потрачено. */
export function sendingDays(count: number, dailyLimit: number, sentToday: number): number {
  const limit = dailyLimit > 0 ? dailyLimit : 1;
  if (count <= 0) return 0;
  const today = Math.max(0, limit - sentToday);
  return count <= today ? 1 : (today > 0 ? 1 : 0) + Math.ceil((count - today) / limit);
}

export const isOver = (broadcast: Pick<FunnelBroadcast, "status">): boolean => broadcast.status === "stopped" || broadcast.status === "finished";

/** Рассылка, которую показывают: закончившуюся и закрытую кнопкой «Закрыть» — нет. */
export function shownBroadcast(broadcast: FunnelBroadcast | null | undefined, dismissedId: string | null): FunnelBroadcast | null {
  if (!broadcast || (isOver(broadcast) && broadcast.id === dismissedId)) return null;
  return broadcast;
}

/** Высота, которую полоса хода и полоса выбора отнимают у доски: без этого страница листалась бы вместе с доской. */
export function boardExtra({ strip, bar }: Readonly<{ strip: boolean; bar: boolean }>): string {
  return `${(strip ? 4.875 : 0) + (bar ? 6.125 : 0)}rem`;
}

/** Почему сейчас нельзя запустить новую рассылку; `null` — можно. */
export function sendBlocker(state: FunnelBroadcastState | null): "loading" | "disabled" | "sender_offline" | "busy" | null {
  if (!state) return "loading";
  if (!state.enabled) return "disabled";
  if (!state.senderOnline) return "sender_offline";
  return state.broadcast && !isOver(state.broadcast) ? "busy" : null;
}

export type RequestKey = Readonly<{ key: string; id: string }>;

/**
 * Один requestId на один черновик: тот же текст тем же людям (двойной клик, повтор после обрыва) идёт с прежним id, и второй
 * рассылки не будет; изменили текст или людей — новый id.
 */
export function requestFor(previous: RequestKey | null, leadIds: readonly string[], text: string, makeId: () => string): RequestKey {
  const key = JSON.stringify([text, [...leadIds].sort()]);
  return previous?.key === key ? previous : { key, id: makeId() };
}
