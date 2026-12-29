export type V3InboxHrefCursor = Readonly<{
  sortAt: string;
  id: string;
  /** «Неотвеченные»: the row of the cursor awaits our answer (migration 279). */
  waiting?: boolean;
}>;

/**
 * «Сортировка» of the WhatsApp list (owner request 08.10.2026): «Сначала
 * новые» — the default, with no URL parameter, so opening the section always
 * starts there; «Неотвеченные» — `sort=unanswered`.
 */
export type V3InboxSort = "newest" | "unanswered";

/**
 * Вкладки очереди (решение владельца 11.12.2026): «Все» - без параметра, «Мои» - `tab=mine` (чаты лидов, которые ведёт
 * сам сотрудник). Вкладку «Ждут ответа» владелец убрал 27.12.2026: это то же, что порядок «Неотвеченные».
 */
export type V3InboxTab = "all" | "mine";

/** Вкладка очереди -> параметры чтения списка: «Мои» - чаты лидов сотрудника (440, правило ответственного - 507). */
export function inboxTabListOptions(tab: V3InboxTab): Readonly<{ mineOnly?: true }> {
  return tab === "mine" ? { mineOnly: true } : {};
}

export type V3InboxHrefFilters = Readonly<{
  query: string | null;
  sort: V3InboxSort;
  /** Нет значения - «Все». */
  tab?: V3InboxTab;
}>;

/**
 * Прежние «только ждущие» — `waiting=1` (переключатель до 08.10.2026) и `tab=waiting` (вкладка до 27.12.2026) —
 * открывают «Неотвеченные» с первой страницы. Обычный адрес — `null`.
 */
export function legacyWaitingHref({
  waiting,
  tab,
  query,
  conversationId,
}: Readonly<{
  waiting: boolean;
  tab: string | string[] | undefined;
  query: string | null;
  conversationId: string | null;
}>): string | null {
  if (!waiting && tab !== "waiting") return null;
  return buildV3InboxHref({ conversationId: conversationId ?? undefined, filters: { query, sort: "unanswered" } });
}

export function buildV3InboxHref({
  conversationId,
  queueCursor,
  messageCursor,
  filters,
}: Readonly<{
  conversationId?: string;
  queueCursor?: V3InboxHrefCursor | null;
  messageCursor?: V3InboxHrefCursor | null;
  filters: V3InboxHrefFilters;
}>): string {
  const query = new URLSearchParams();
  if (filters.query) query.set("q", filters.query);
  if (filters.tab === "mine") query.set("tab", filters.tab);
  if (filters.sort === "unanswered") query.set("sort", "unanswered");
  if (queueCursor) {
    query.set("before_at", queueCursor.sortAt);
    query.set("before_id", queueCursor.id);
    if (queueCursor.waiting !== undefined) {
      query.set("before_waiting", queueCursor.waiting ? "1" : "0");
    }
  }
  if (conversationId) query.set("conversation", conversationId);
  if (messageCursor) {
    query.set("messages_before_at", messageCursor.sortAt);
    query.set("messages_before_id", messageCursor.id);
  }

  const serialized = query.toString();
  return serialized ? `/inbox?${serialized}` : "/inbox";
}
