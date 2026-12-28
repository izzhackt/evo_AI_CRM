import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import type { KnowledgeView } from "../KnowledgeTree";

export type KnowledgeAct = "restore" | "unarchive" | "rename" | "move" | "assign" | "export" | "archive" | "trash";

export const ACT_NAMES: Readonly<Record<KnowledgeAct, string>> = {
  restore: "Восстановить", unarchive: "Вернуть из архива", rename: "Переименовать", move: "Переместить",
  assign: "Привязать к делу", export: "Выгрузить", archive: "Архивировать", trash: "В корзину",
};

/** Кнопки строки выбранного; остальное там лежит в «⋯». */
export const MAIN_ACTS: readonly KnowledgeAct[] = ["restore", "unarchive", "move", "trash"];

/**
 * Что можно сделать с этими материалами: одни правила у меню «⋯» плитки и строки и у строки выбранного. Из корзины — только вернуть и выгрузить;
 * привязать к делу можно материал клиентской базы без дела; переименовать — что-то одно.
 */
export function actsFor(items: readonly KnowledgeItem[], view: KnowledgeView): readonly KnowledgeAct[] {
  if (items.length === 0) return [];
  if (view === "trash") return ["restore", "export"];
  const archived = view === "archive";
  const acts: KnowledgeAct[] = archived ? ["unarchive"] : [];
  if (items.length === 1) acts.push("rename");
  acts.push("move");
  if (items.every((item) => item.area === "clients" && !item.client_case_id && !item.archived_at)) acts.push("assign");
  acts.push("export");
  if (!archived) acts.push("archive");
  acts.push("trash");
  return acts;
}
