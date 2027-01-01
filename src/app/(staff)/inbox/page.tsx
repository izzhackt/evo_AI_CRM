import { notFound, redirect } from "next/navigation";

import { InboxNextLazy } from "@/components/staff/inbox-next/InboxNextLazy";
import { isStaffPreview, staffHasPermission, staffPresentationCan, staffWorksSales } from "@/lib/platform-access";
import {
  parsePlatformConversationCursor,
  parsePlatformRouteUuid,
  type PlatformConversationCursor,
  type PlatformConversationQueueCursor,
} from "@/lib/platform-communications";
import { requireV3PageActor } from "@/lib/platform-guards";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { readConversationCaseId } from "@/lib/v3/conversation-case-source";
import { buildV3InboxHref, legacyWaitingHref, type V3InboxSort, type V3InboxTab } from "@/lib/v3/inbox-href";
import { inboxChatForLeadCard } from "@/lib/v3/inbox-lead-card";
import { readInboxLeadCard } from "@/lib/v3/inbox-lead-card-source";
import { v3InboxProfileHref } from "@/lib/v3/inbox-profile-link";
import { readV3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import type { InboxLeadPaneData } from "@/lib/v3/inbox-lead-pane";
import { readInboxLeadPane } from "@/lib/v3/inbox-lead-pane-source";
import { readInbox } from "@/lib/v3/inbox-source";
import { DIAL_OFF, type DialOptions } from "@/lib/v3/telephony-dial";
import { readDialOptions } from "@/lib/v3/telephony-dial-source";
import { readInboxAssistantConfig } from "@/lib/server/inbox-assistant";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inbox" };

type SearchParams = Readonly<{
  q?: string | string[];
  /** Прежняя ссылка «Только ждут ответа»: ведёт в «Неотвеченные». */
  waiting?: string | string[];
  sort?: string | string[];
  /** Вкладка очереди: нет - «Все», `mine` - «Мои»; прежняя `waiting` («Ждут ответа») ведёт в «Неотвеченные». */
  tab?: string | string[];
  conversation?: string | string[];
  before_at?: string | string[];
  before_id?: string | string[];
  before_waiting?: string | string[];
  messages_before_at?: string | string[];
  messages_before_id?: string | string[];
}>;

/**
 * Inbox (решение владельца 06.10.2026): полноценный чат вместо блока «Ответ и отправка». Подтверждения одной отправки и панели
 * синхронизации с внешней CRM на этой странице нет; окно ИИ «Помочь с ответом» (план ИИ-агента §12.1) — у отдела продаж, кроме
 * просмотра роли: оно готовит черновик, отправляет сотрудник из поля внизу чата.
 *
 * Продажи видят общую очередь: вкладки «Мои / Все», панель лида, «Карточка лида». Куратор (28.12.2026) — только чаты своих
 * студентов, без всего этого, а шапка чата ведёт в дело. Какие чаты кому открыты, решает база (492).
 */
export default async function InboxPart({
  searchParams,
}: Readonly<{ searchParams: Promise<SearchParams> }>) {
  const [query, actor] = await Promise.all([
    searchParams,
    requireV3PageActor("/inbox"),
  ]);
  assertExpectedQueryKeys(query);
  const conversationId = parseConversationId(query.conversation);
  const inboxQuery = parseInboxQuery(query.q);
  // «Только ждут ответа» заменила «Сортировка» (08.10.2026), вкладку «Ждут ответа» убрали (27.12.2026):
  // прежние ссылки открывают «Неотвеченные».
  const legacyHref = legacyWaitingHref({
    waiting: parseLegacyWaiting(query.waiting),
    tab: query.tab,
    query: inboxQuery,
    conversationId,
  });
  if (legacyHref) redirect(legacyHref);
  const sort = parseSort(query.sort);
  const worksSales = staffWorksSales(actor);
  // Вкладка «Мои» есть только у продаж; прежняя ссылка у куратора открывает тот же список его студентов.
  const tab = parseTab(query.tab, worksSales);
  const queueCursor = parseQueueCursor(sort, query.before_at, query.before_id, query.before_waiting);
  const messageCursor = parseCursor(
    query.messages_before_at,
    query.messages_before_id,
  );
  if (conversationId === null && messageCursor !== null) notFound();
  // Ранние сообщения подгружаются в самой ленте («Показать ранее»); прежние
  // ссылки на страницу сообщений открывают чат с последних сообщений.
  if (conversationId !== null && messageCursor !== null) {
    redirect(buildV3InboxHref({
      conversationId,
      queueCursor,
      filters: { query: inboxQuery, sort, tab },
    }));
  }

  let { view } = await readInbox(actor, {
    conversationId,
    queueCursor,
    query: inboxQuery,
    sort,
    tab,
  });
  if (conversationId !== null && view.selected === null) notFound();

  let profileHref: string | null = null;
  let profileLabel = "Открыть профиль";
  let canOpenLead = false;
  let mediaAttachmentContext: Awaited<
    ReturnType<typeof readV3InboxMediaAttachmentContext>
  > = null;
  // «Позвонить» («Телефония Beeline KG», T7): только у диалога с привязанным лидом — набор получает
  // идентификатор лида, а номер берётся на сервере. Нет лида, права или сбой — кнопки нет.
  let dial: DialOptions = DIAL_OFF;
  // Панель лида справа от чата (решение владельца 11.12.2026): читается только у чата с лидом и идёт вместе с остальным.
  let leadPane: InboxLeadPaneData | null = null;
  // Почему у чата с лидом нет «Карточки лида»: лид у другого менеджера или его ещё берут в воронке (№17, №22).
  let leadNote: string | null = null;
  if (view.selected) {
    const selected = view.selected;
    let studentCaseId: string | null;
    let leadCard: Awaited<ReturnType<typeof readInboxLeadCard>>;
    [mediaAttachmentContext, dial, leadPane, studentCaseId, leadCard] = await Promise.all([
      readV3InboxMediaAttachmentContext(actor, {
        conversationId: selected.id,
        studentCaseId: selected.canonicalContext.studentCaseId,
        media: selected.chat.messages.flatMap((message) => message.media),
      }),
      selected.canonicalContext.leadId ? readDialOptions(actor) : Promise.resolve(DIAL_OFF),
      selected.canonicalContext.leadId ? readInboxLeadPane(actor, selected.canonicalContext.leadId) : Promise.resolve(null),
      // Приём WhatsApp и Instagram чат к делу не привязывает: дело студента для ссылки куратора находит база.
      selected.canonicalContext.studentCaseId === null && !worksSales
        ? readConversationCaseId(actor, selected.id) : Promise.resolve(selected.canonicalContext.studentCaseId),
      // Откроется ли карточка лида и «Заметка» — по правилу страницы профиля, отвечает база.
      selected.canonicalContext.leadId && staffPresentationCan(actor, "sales.read")
        ? readInboxLeadCard(actor, selected.id, selected.canonicalContext.leadId) : Promise.resolve(null),
    ]);
    const lead = inboxChatForLeadCard(leadCard, { view, dial, leadId: selected.canonicalContext.leadId, worksSales });
    ({ view, dial, note: leadNote } = lead);
    profileHref = v3InboxProfileHref(actor, { leadId: lead.leadId, studentCaseId });
    profileLabel = profileHref?.startsWith("/profile?case=") ? "Открыть дело" : "Карточка лида";
    // Приём WhatsApp лида не заводит: тогда карточка открывается командой, которая найдёт его по номеру или заведёт (464).
    canOpenLead = profileHref === null && selected.canonicalContext.leadId === null && selected.canonicalContext.studentCaseId === null
      && !isStaffPreview(actor) && staffPresentationCan(actor, "sales.read") && staffHasPermission(actor, "lead.sales.workflow.manage");
  }

  // Окно ИИ: право — подсказка меню; доступ к диалогу, согласие и лимиты решает
  // база по каждому запросу. Без секрета агента окно говорит «не подключён».
  const assistant = await readInboxAssistantConfig(actor);

  // Подключает Администратор — только ему ссылка на Настройки (не в просмотре роли).
  const settingsHref = actor.systemRole === "admin" && actor.presentationRole === null
    ? "/settings?section=integrations"
    : null;

  // «Новый вид» (единственный вид, #1327): список и шапка диалога; движок чата (`InboxChat`) тот же.
  return (
    <InboxNextLazy
      view={view}
      profileHref={profileHref}
      profileLabel={profileLabel}
      canOpenLead={canOpenLead}
      leadNote={leadNote}
      settingsHref={settingsHref}
      storageScope={`${actor.organizationId}:${actor.membershipId}`}
      mediaAttachmentContext={mediaAttachmentContext}
      assistant={assistant}
      dial={dial}
      presence={view.selected &&!isStaffPreview(actor) ? {
        organizationId: actor.organizationId,
        membershipId: actor.membershipId,
        realtime: getSupabasePublicConfig(),
      } : null}
      leadPane={leadPane}
    />
  );
}

function assertExpectedQueryKeys(params: SearchParams): void {
  const allowed = new Set([
    "q",
    "waiting",
    "sort",
    "tab",
    "conversation",
    "before_at",
    "before_id",
    "before_waiting",
    "messages_before_at",
    "messages_before_id",
  ]);
  if (Object.keys(params).some((key) => !allowed.has(key))) notFound();
}

function parseInboxQuery(raw: string | string[] | undefined): string | null {
  const value = singleValue(raw);
  if (value === undefined) return null;
  const normalized = value.trim();
  if (normalized.length > 200) notFound();
  return normalized || null;
}

function parseLegacyWaiting(raw: string | string[] | undefined): boolean {
  const value = singleValue(raw);
  if (value === undefined) return false;
  if (value !== "1") notFound();
  return true;
}

/** Без параметра — «Сначала новые»: раздел всегда открывается с него. */
function parseSort(raw: string | string[] | undefined): V3InboxSort {
  const value = singleValue(raw);
  if (value === undefined) return "newest";
  if (value !== "unanswered") notFound();
  return "unanswered";
}

/** Без параметра - «Все»; чужое значение - 404, как у порядка. У того, кто не ведёт продажи, вкладок нет: всегда «Все». */
function parseTab(raw: string | string[] | undefined, worksSales: boolean): V3InboxTab {
  const value = singleValue(raw);
  if (value === undefined) return "all";
  if (value !== "mine") notFound();
  return worksSales ? value : "all";
}

/**
 * Курсор списка. В «Неотвеченных» он несёт группу своей строки
 * (`before_waiting`: 1 — ждёт ответа, 0 — остальные); в «Сначала новые» её нет.
 */
function parseQueueCursor(
  sort: V3InboxSort,
  rawSortAt: string | string[] | undefined,
  rawId: string | string[] | undefined,
  rawWaiting: string | string[] | undefined,
): PlatformConversationQueueCursor | null {
  const cursor = parseCursor(rawSortAt, rawId);
  const waiting = singleValue(rawWaiting);
  if (sort === "newest" || cursor === null) {
    if (waiting !== undefined) notFound();
    return cursor;
  }
  if (waiting !== "1" && waiting !== "0") notFound();
  return Object.freeze({ ...cursor, waiting: waiting === "1" });
}

function parseConversationId(raw: string | string[] | undefined): string | null {
  const value = singleValue(raw);
  if (value === undefined) return null;
  const conversationId = parsePlatformRouteUuid(value);
  if (conversationId === null) notFound();
  return conversationId;
}

function parseCursor(
  rawSortAt: string | string[] | undefined,
  rawId: string | string[] | undefined,
): PlatformConversationCursor | null {
  const sortAt = singleValue(rawSortAt);
  const id = singleValue(rawId);
  if (sortAt === undefined && id === undefined) return null;
  if (sortAt === undefined || id === undefined) notFound();
  const cursor = parsePlatformConversationCursor(sortAt, id);
  if (cursor === null) notFound();
  return cursor;
}

function singleValue(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) notFound();
  return value;
}
