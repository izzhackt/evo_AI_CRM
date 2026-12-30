import { hasVisibleText } from "../visible-text.ts";

/**
 * «Неразобранное» (владелец 26.12.2026, миграция 470): чатовые лиды первого этапа без ответственного. Разбор ответа
 * `platform.staff_sales_unsorted_v1` и правило, когда колонка стоит на доске. Чтение терпимо к новым ключам.
 */
export type UnsortedLead = Readonly<{
  leadId: string;
  name: string;
  conversationId: string;
  /** Откуда чат (472); ответ базы до 472 без ключа — WhatsApp. */
  channel: "whatsapp" | "instagram";
  /** Последнее сообщение клиента; у вложения без подписи текста нет. */
  lastText: string | null;
  lastAt: string;
  /** Фото чата (#1866): не из ответа базы, его добавляет страница; смысл — как `PipelineLead.photoUrl`. */
  photoUrl?: string | null;
}>;

export type SalesUnsorted = Readonly<{ total: number; rows: readonly UnsortedLead[] }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseRow(value: unknown): UnsortedLead | null {
  if (typeof value !== "object" || value === null) return null;
  const { lead_id: leadId, name, conversation_id: conversationId, channel, last_text: lastText, last_at: lastAt } =
    value as Record<string, unknown>;
  if (
    typeof leadId !== "string" || !UUID.test(leadId) ||
    typeof conversationId !== "string" || !UUID.test(conversationId) ||
    typeof lastAt !== "string" || Number.isNaN(Date.parse(lastAt))
  ) return null;
  return {
    leadId,
    conversationId,
    channel: channel === "instagram" ? "instagram" : "whatsapp",
    lastAt,
    name: typeof name === "string" && hasVisibleText(name) ? name.trim() : "Лид без имени",
    lastText: typeof lastText === "string" && lastText.trim() ? lastText.trim() : null,
  };
}

/** `null` — смотрящему колонка не положена или ответ не тот, что ждали: доска остаётся без неё. */
export function parseSalesUnsorted(data: unknown): SalesUnsorted | null {
  if (typeof data !== "object" || data === null) return null;
  const { eligible, total, rows } = data as Record<string, unknown>;
  if (eligible !== true || typeof total !== "number" || !Array.isArray(rows)) return null;
  const parsed = rows.map(parseRow);
  if (parsed.some((row) => row === null)) return null;
  return { total, rows: parsed as UnsortedLead[] };
}

/**
 * Срок, ответственный или «Мои» колонку убирают: у этих лидов нет ни того, ни другого. Поиск сужает и её (по имени и тексту). Отмечена ли
 * она среди этапов, решает доска (`pipeline-stage-ticks.ts`).
 */
export function unsortedForBoard(
  unsorted: SalesUnsorted | null,
  view: Readonly<{ due: string; assignment: string; owner: string | null; query: string | null }>,
): SalesUnsorted | null {
  if (!unsorted || view.due !== "all" || view.owner !== null || view.assignment === "mine") return null;
  const needle = view.query?.trim().toLocaleLowerCase("ru") ?? "";
  if (!needle) return unsorted;
  const rows = unsorted.rows.filter((row) => `${row.name}\n${row.lastText ?? ""}`.toLocaleLowerCase("ru").includes(needle));
  return { total: rows.length, rows };
}
