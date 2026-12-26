import { notFound, redirect } from "next/navigation";

import { inboxNotConnected } from "@/components/staff/Inbox";
import { InboxNextLazy } from "@/components/staff/inbox-next/InboxNextLazy";
import { isStaffPreview, staffHasPermission, staffPresentationCan } from "@/lib/platform-access";
import {
  parsePlatformConversationCursor,
  parsePlatformRouteUuid,
  type PlatformConversationCursor,
  type PlatformConversationQueueCursor,
} from "@/lib/platform-communications";
import { requireV3PageActor } from "@/lib/platform-guards";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { buildV3InboxHref, type V3InboxSort, type V3InboxTab } from "@/lib/v3/inbox-href";
import { v3InboxProfileHref } from "@/lib/v3/inbox-profile-link";
import { readV3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import type { InboxLeadPaneData } from "@/lib/v3/inbox-lead-pane";
import { readInboxLeadPane } from "@/lib/v3/inbox-lead-pane-source";
import { readInbox } from "@/lib/v3/inbox-source";
import { DIAL_OFF, type DialOptions } from "@/lib/v3/telephony-dial";
import { readDialOptions } from "@/lib/v3/telephony-dial-source";
import { aiAgentFeatureOn } from "@/lib/server/ai-agent-internal-auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "WhatsApp" };

type SearchParams = Readonly<{
  q?: string | string[];
  /** Прежняя ссылка «Только ждут ответа»: ведёт в «Неотвеченные». */
  waiting?: string | string[];
  sort?: string | string[];
  /** Вкладка очереди: нет - «Все», `mine` - «Мои», `waiting` - «Ждут ответа». */
  tab?: string | string[];
  conversation?: string | string[];
  before_at?: string | string[];
  before_id?: string | string[];
  before_waiting?: string | string[];
  messages_before_at?: string | string[];
  messages_before_id?: string | string[];
}>;

/**
 * «Продажи → WhatsApp» (решение владельца 06.10.2026): полноценный чат вместо
 * блока «Ответ и отправка». Подтверждения одной отправки и панели
 * синхронизации с внешней CRM на этой странице нет; окно ИИ «Помочь с
 * ответом» (план ИИ-агента §12.1) — у того, у кого есть ai.agent.use, кроме
 * просмотра роли: оно готовит черновик, отправляет сотрудник из поля внизу чата.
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
  // «Только ждут ответа» заменила «Сортировка» (решение владельца 08.10.2026):
  // прежняя ссылка открывает «Неотвеченные» с первой страницы.
  if (parseLegacyWaiting(query.waiting)) {
    redirect(buildV3InboxHref({
      conversationId: conversationId ?? undefined,
      filters: { query: inboxQuery, sort: "unanswered" },
    }));
  }
  const sort = parseSort(query.sort);
  const tab = parseTab(query.tab);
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

  const { view } = await readInbox(actor, {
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
  if (view.selected) {
    const selected = view.selected;
    [mediaAttachmentContext, dial, leadPane] = await Promise.all([
      readV3InboxMediaAttachmentContext(actor, {
        conversationId: selected.id,
        studentCaseId: selected.canonicalContext.studentCaseId,
        media: selected.chat.messages.flatMap((message) => message.media),
      }),
      selected.canonicalContext.leadId ? readDialOptions(actor) : Promise.resolve(DIAL_OFF),
      selected.canonicalContext.leadId ? readInboxLeadPane(actor, selected.canonicalContext.leadId) : Promise.resolve(null),
    ]);
    profileHref = v3InboxProfileHref(actor, selected.canonicalContext);
    profileLabel = profileHref?.startsWith("/profile?case=") ? "Открыть дело" : "Карточка лида";
    // Приём WhatsApp лида не заводит: тогда карточка открывается командой, которая найдёт его по номеру или заведёт (464).
    canOpenLead = profileHref === null && selected.canonicalContext.leadId === null && selected.canonicalContext.studentCaseId === null
      && !isStaffPreview(actor) && staffPresentationCan(actor, "sales.read") && staffHasPermission(actor, "lead.sales.workflow.manage");
  }

  // Окно ИИ: право — подсказка меню; доступ к диалогу, согласие и лимиты решает
  // база по каждому запросу. Без секрета агента окно говорит «не подключён».
  const assistant = !isStaffPreview(actor) && staffHasPermission(actor, "ai.agent.use")
    ? { featureOn: aiAgentFeatureOn() }
    : null;

  // Не подключён и пусто: считать нечего, числа в заголовке нет. Подключает
  // Администратор — только ему ссылка на Настройки (не в просмотре роли).
  const notConnected = inboxNotConnected(view);
  // Число — размер страницы, не всех диалогов: со следующей страницей оно «50» вместо настоящего итога, поэтому числа нет.
  const paged = view.queueOlderHref !== null || view.queueNewestHref !== null;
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
      count={notConnected || paged ? null : view.conversations.length}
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

/** Без параметра - «Все»; чужое значение - 404, как у порядка. */
function parseTab(raw: string | string[] | undefined): V3InboxTab {
  const value = singleValue(raw);
  if (value === undefined) return "all";
  if (value !== "mine" && value !== "waiting") notFound();
  return value;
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
