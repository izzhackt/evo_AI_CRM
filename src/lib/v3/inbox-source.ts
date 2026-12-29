import "server-only";

import { randomUUID } from "node:crypto";

import type {
  InboxChatModel,
  InboxConversation,
  InboxSelectedConversation,
  InboxView,
} from "@/components/staff/Inbox";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import {
  conversationAvatarUrl,
  getPlatformConversationAvatars,
  getPlatformConversationCommandContext,
  getPlatformConversationLastMessages,
  getPlatformWahaSessionHealth,
  getPlatformWhatsAppChatState,
  getPlatformWhatsAppThread,
  listPlatformConversations,
  searchPlatformConversationMessages,
  type PlatformConversationMessageHit,
  type PlatformConversationCursor,
  type PlatformConversationLastMessage,
  type PlatformConversationQueueCursor,
  type PlatformConversationSummary,
  type PlatformWhatsAppContact,
  type PlatformWhatsAppChatAttempt,
  type PlatformWhatsAppChatMessage,
  type PlatformWhatsAppChatState,
} from "@/lib/platform-communications";
import { isStaffPreview, staffPresentationCan, staffWorksSales } from "@/lib/platform-access";
import { isFreshWorkingWahaSession } from "@/lib/provider-display-status";
import { isPlatformWahaIngressEnabled } from "@/lib/server/platform-waha-ingress-config";
import { isPlatformWazzupIngressEnabled } from "@/lib/server/platform-wazzup-ingress-config";
import { readPlatformWhatsAppTransport, type PlatformWhatsAppTransport } from "@/lib/platform-whatsapp-transport";
import { wazzupChatChannelState, wazzupInboxChannelState } from "@/lib/v3/wazzup-words";
import { withLivePlatformWahaHealth } from "@/lib/server/platform-waha-live-health";
import { aiAutosendServerState } from "@/lib/server/ai-agent-send-config";
import { aiAutosendAnswersHere } from "@/lib/v3/ai-agent-autosend";
import { readAiAutosendChat } from "@/lib/v3/ai-agent-autosend-source";
import { buildV3InboxHref, inboxTabListOptions, type V3InboxHrefFilters, type V3InboxTab } from "@/lib/v3/inbox-href";
import { textOnlyHits, type InboxMessageHit } from "@/lib/v3/inbox-search";
import { inboxPresentationQueue, inboxReadsNightReply, inboxReplyActor } from "@/lib/v3/inbox-access";
import { inboxCallSignatureParts, toInboxCalls, type InboxCalls } from "@/lib/v3/inbox-calls";
import { readInboxLeadCalls } from "@/lib/v3/inbox-calls-source";
import { readInboxLeadNotes } from "@/lib/v3/inbox-notes-source";
import {
  readV3InboxMediaAttachmentContext,
  toV3InboxMessageMedia,
  type V3InboxMediaAttachmentContext,
} from "@/lib/v3/inbox-media";
import { readLeadHandoffStrip } from "@/lib/v3/sales-numbers-source";
import { readLeadTimelineEvents } from "@/lib/v3/lead-timeline-source";
import type { LeadCallsState } from "@/lib/v3/telephony-lead-calls";
import type { LeadTimelineEvent } from "@/lib/v3/lead-timeline";
import { chatChannel, whatsAppChatTitle } from "@/lib/v3/whatsapp-contact";
import { readWhatsAppContacts } from "@/lib/v3/whatsapp-contact-source";
import { salesStageChip } from "@/lib/v3/stages";
import { getPlatformSalesLead } from "@/lib/platform-sales";
import {
  inboxListTime,
  inboxPulseSignature,
  type InboxChatAttempt,
  type InboxChatMessage,
  type InboxReplyAccess,
  chatMessageOrigin,
  conversationIsReceiveOnly,
  replyAccessFor,
} from "@/lib/v3/whatsapp-chat";

const INBOX_PAGE_SIZE = 50;
const MESSAGE_PAGE_SIZE = 50;

const BISHKEK_TIME = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Bishkek",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export type InboxReadOptions = Readonly<{
  conversationId: string | null;
  /** «Неотвеченные» — с группой строки курсора (`waiting`), иначе без неё. */
  queueCursor: PlatformConversationQueueCursor | null;
  query: string | null;
} & Pick<V3InboxHrefFilters, "sort"> & { tab?: V3InboxTab }>;

export type InboxReadModel = Readonly<{
  view: InboxView;
}>;

function formatInboxTime(value: string): string {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) {
    throw new Error("V3 inbox is unavailable.");
  }
  return BISHKEK_TIME.format(parsed).replace(",", "");
}

/**
 * `receiveOnly` - действующий путь Wazzup: ответить из EVO нельзя ни в одном чате, в том числе в прежних чатах WAHA
 * (план Wazzup §8, ворота отправки в базе). В вид страницы попадает только `channelState`.
 */
type InboxChannelStatus = Pick<InboxSelectedConversation, "channelState"> & Readonly<{ receiveOnly?: boolean; wazzupSend?: boolean }>;

async function readInboxChannelStatus(
  actor: ActivePlatformActor,
  transportRead: Promise<PlatformWhatsAppTransport | null>,
  /** Живая проба WAHA: нужна списку и чату сессии CRM; у чата прежней сессии её состояние к нему не относится (`unknown`). */
  probeWaha = true,
): Promise<InboxChannelStatus> {
  try {
    // Путь Wazzup: состояние берётся из канала Wazzup (одна функция чтения), живой пробы WAHA нет.
    const transport = await transportRead;
    if (transport?.activeTransport === "wazzup") {
      return Object.freeze({
        channelState: wazzupInboxChannelState(transport, isPlatformWazzupIngressEnabled()),
        receiveOnly: true,
        wazzupSend: transport.canReply && transport.replyMode === "wazzup",
      });
    }
    if (!probeWaha) return Object.freeze({ channelState: "unknown" });
    // The recorded status only says when the session last changed; the live
    // probe says what it is now, so a warning does not go stale. A working
    // channel is not announced (owner, 07.10.2026: «уберем давай это»).
    const health = await withLivePlatformWahaHealth(
      actor.organizationId,
      await getPlatformWahaSessionHealth(actor, "crm_primary"),
    );
    // Нет строки о сессии CRM — WhatsApp к CRM не подключали (чтение
    // прошло; сбой чтения — ниже, «unavailable»).
    const channelState: InboxChannelStatus["channelState"] =
      health === null
        ? "not_connected"
        : isFreshWorkingWahaSession(health)
          ? "ready"
          : "attention";
    return Object.freeze({
      // Сессия работает, но приём выключен на сервере: «подключён» было бы
      // неправдой — входящие в CRM не попадают.
      channelState:
        channelState === "ready" && !isPlatformWahaIngressEnabled()
          ? "intake_off"
          : channelState,
    });
  } catch {
    // Session health is informational. Queue, transcript and command-authority
    // failures retain their existing fail-closed path; the send itself is
    // gated by the database's own readiness check.
    return Object.freeze({ channelState: "unavailable" });
  }
}

function formatWaitingRu(sinceIso: string): string | null {
  const since = new Date(sinceIso);
  if (!Number.isFinite(since.valueOf())) return null;
  const elapsedMs = Date.now() - since.valueOf();
  if (elapsedMs < 0) return null;
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч`;
  return `${Math.floor(hours / 24)} дн`;
}

/**
 * Начало последнего сообщения для строк списка (438). Чтение информационное: сбой, отказ или ещё не применённая
 * миграция - пустой ответ, и список рисуется без превью, как раньше.
 */
async function readLastMessages(
  actor: ActivePlatformActor,
  ids: readonly string[],
): Promise<ReadonlyMap<string, PlatformConversationLastMessage>> {
  try {
    return await getPlatformConversationLastMessages(actor, ids);
  } catch {
    return new Map();
  }
}

/**
 * Фото профиля для строк списка и открытого чата (482): адрес своего маршрута с версией. Чтение украшает список:
 * сбой, отказ или ещё не применённая миграция - пустой ответ, и чаты рисуются со значком человека.
 */
async function readAvatarUrls(
  actor: ActivePlatformActor,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  try {
    const versions = await getPlatformConversationAvatars(actor, ids);
    return new Map([...versions].map(([id, version]) => [id, conversationAvatarUrl(id, version)]));
  } catch {
    return new Map();
  }
}

function toInboxConversation(
  summary: PlatformConversationSummary,
  queueCursor: PlatformConversationQueueCursor | null,
  filters: V3InboxHrefFilters,
  contact: PlatformWhatsAppContact | undefined,
  last: PlatformConversationLastMessage | undefined,
  readAt: string,
  avatarUrl: string | undefined,
): InboxConversation {
  const title = whatsAppChatTitle(summary.subject, contact);
  return Object.freeze({
    id: summary.id,
    person: title.name,
    phone: title.phone,
    ...(title.channel ? { channel: title.channel } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    queue: summary.queue,
    status: summary.status,
    updatedAt: formatInboxTime(summary.sortAt),
    listTime: inboxListTime(summary.sortAt, readAt),
    lastMessage: last && (last.excerpt !== null || last.media !== null)
      ? Object.freeze({ mine: last.direction === "outbound", text: last.excerpt, media: last.media })
      : null,
    waitingSince: summary.waitingSince
      ? formatInboxTime(summary.waitingSince)
      : null,
    waitingSinceIso: summary.waitingSince,
    awaitingReplyFor: summary.waitingSince
      ? formatWaitingRu(summary.waitingSince)
      : null,
    href: buildV3InboxHref({
      conversationId: summary.id,
      queueCursor,
      filters,
    }),
  });
}

export function toInboxChatMessage(
  message: PlatformWhatsAppChatMessage,
  viewerMembershipId: string,
  /** Чат пришёл через Wazzup: исходящее без других следов - ответ продавца вне EVO. */
  viaWazzup = false,
): InboxChatMessage {
  return Object.freeze({
    id: message.id,
    inbound: message.direction === "inbound",
    body: message.bodyText,
    createdAt: message.createdAt,
    origin: chatMessageOrigin(message.origin, message.direction === "inbound", viaWazzup),
    senderName: message.senderName,
    senderIsViewer: message.senderMembershipId !== null
      && message.senderMembershipId === viewerMembershipId.toLowerCase(),
    ack: message.direction === "outbound" ? message.wahaAckName : null,
    media: Object.freeze(message.media.map(toV3InboxMessageMedia)),
  });
}

function toInboxChatAttempt(
  attempt: PlatformWhatsAppChatAttempt,
  viewerMembershipId: string,
): InboxChatAttempt {
  // Автоответ (P4) подписан ответственным, но это не его сообщение: ни
  // «Повторить» тем же запросом, ни «Вернуть текст в поле».
  const autoreply = attempt.kind === "ai_autosend";
  return Object.freeze({
    autoreply,
    attemptId: attempt.attemptId,
    workItemId: attempt.workItemId,
    requestId: attempt.requestId,
    status: attempt.status,
    reconciliationRequired: attempt.reconciliationRequired,
    text: attempt.finalText,
    authorName: attempt.authorizedByName,
    authorIsViewer: !autoreply && attempt.authorizedByMembershipId === viewerMembershipId.toLowerCase(),
    at: attempt.authorizedAt,
    claimedAt: attempt.claimedAt,
    sourceMessageId: attempt.sourceMessageId,
    failureCode: attempt.failureCode,
    readback: attempt.latestReconciliationOutcome,
    readbackSettled: attempt.readbackSettled,
  });
}

/** Подпись списка для опроса: строки первой страницы, без текста и имён. */
export function inboxListSignature(rows: readonly PlatformConversationSummary[]): string {
  return inboxPulseSignature(rows.flatMap((row) => [row.id, row.sortAt, row.waitingSince, row.lastMessageAt]));
}

/** Подпись открытого чата для опроса: последнее сообщение, состояния отправок и звонки лида. */
export function inboxChatSignature(state: PlatformWhatsAppChatState, calls: LeadCallsState | null): string {
  return inboxPulseSignature([
    state.newestMessageId,
    state.newestMessageAt,
    state.latestInboundMessageId,
    ...state.attempts.flatMap((attempt) => [
      attempt.workItemId,
      attempt.status,
      attempt.latestReconciliationOutcome,
      attempt.lastReconciledAt,
      attempt.readbackSettled ? "settled" : null,
    ]),
    ...inboxCallSignatureParts(calls),
  ]);
}

function replyAccessOf(
  actor: ActivePlatformActor,
  conversation: PlatformConversationSummary,
  state: PlatformWhatsAppChatState,
  channelState: InboxSelectedConversation["channelState"],
  /** Действующий путь - Wazzup: прежние чаты WAHA закрыты, беседы Wazzup отвечаемы только при включённой отправке. */
  receiveOnly: boolean,
  wazzupSend: boolean,
): InboxReplyAccess {
  const who = inboxReplyActor(actor);
  return replyAccessFor({
    role: who,
    sessionName: conversation.wahaSessionName,
    receiveOnly,
    wazzupSend,
    open: conversation.status === "open",
    hasClientMessage: state.latestInboundMessageId !== null,
    channelState,
  });
}

/** Этап лида словами доски для шапки чата — тому, кто ведёт продажи; без чтения — ничего. */
async function readStage(
  actor: ActivePlatformActor,
  leadId: string | null,
): Promise<InboxChatModel["stage"]> {
  if (leadId === null || !staffPresentationCan(actor, "sales.read") || !staffWorksSales(actor)) return null;
  const read = await readLeadHandoffStrip(actor, leadId);
  if (read.status !== "available") return null;
  const stage = read.strip.stage;
  // Полоса передачи не говорит, кто ведёт лид: на первом этапе это читаем отдельно.
  const owner = stage === "new"
    ? (await getPlatformSalesLead(actor, leadId).catch(() => null))?.currentOwnerMembershipId
    : undefined;
  return salesStageChip(stage, owner);
}

/**
 * Шапка чата «Ночью отвечает автоответчик» (P4): только если автоответчик
 * здесь ответит по-настоящему — включён, не на паузе, чат не исключён, режим
 * «Отвечает» или чат живого теста, отправка включена на сервере, чат не только
 * для чтения (на пути Wazzup ворота отправки закрыты на каждом этапе). Чтение
 * информационное: сбой или отказ — без чипа, чат работает как прежде.
 */
async function readAutoreplyAtNight(
  actor: ActivePlatformActor,
  conversationId: string,
  /** Чат только для чтения (путь Wazzup или беседа Wazzup): автоответчик ничего не отправит, чипа нет. */
  receiveOnly: boolean,
): Promise<boolean> {
  if (!inboxReadsNightReply(actor, receiveOnly)) return false;
  try {
    const read = await readAiAutosendChat(actor, conversationId);
    return read.status === "available" && aiAutosendAnswersHere(read.data, aiAutosendServerState() === "on");
  } catch {
    return false;
  }
}

/**
 * «Найдено в сообщениях»: поиск по тексту сообщений идёт рядом со списком и только на его первой странице (курсор списка
 * листает чаты по имени и номеру, смешивать с ним тексты значило бы терять или повторять строки). Чтение
 * информационное: сбой или ещё не применённая миграция - пустой ответ, список работает как прежде.
 */
async function readMessageHits(
  actor: ActivePlatformActor,
  options: InboxReadOptions,
  queue: ReturnType<typeof inboxPresentationQueue>,
): Promise<readonly PlatformConversationMessageHit[]> {
  if (!options.query || options.queueCursor) return [];
  try {
    return await searchPlatformConversationMessages(actor, {
      query: options.query,
      ...(queue ? { queue } : {}),
    });
  } catch {
    return [];
  }
}

function toInboxMessageHit(
  hit: PlatformConversationMessageHit,
  filters: V3InboxHrefFilters,
  contact: PlatformWhatsAppContact | undefined,
): InboxMessageHit {
  const title = whatsAppChatTitle(hit.subject, contact);
  return Object.freeze({
    id: hit.conversationId,
    person: title.name,
    phone: title.phone,
    updatedAt: formatInboxTime(hit.messageAt),
    snippet: hit.snippet,
    href: buildV3InboxHref({ conversationId: hit.conversationId, filters }),
  });
}

/**
 * One bounded canonical Inbox view. The queue and the selected chat keep
 * their independent reads; transcripts are never preloaded for queue rows.
 * The selected chat is resolved again through the authenticated conversation
 * reader before its canonical EVO identity is exposed, and its reply source
 * is always the latest customer message from the chat state (266), whatever
 * page of the transcript is shown.
 */
/** Лента открытого диалога: один сборщик для «WhatsApp» и для карточки лида. */
async function readThreadChat(
  actor: ActivePlatformActor,
  thread: NonNullable<Awaited<ReturnType<typeof getPlatformWhatsAppThread>>>,
  channelStatusRead: Promise<InboxChannelStatus>,
  readAt: string,
) {
  const [context, channelStatus, state] = await Promise.all([
    getPlatformConversationCommandContext(actor, thread.conversation.id),
    channelStatusRead,
    getPlatformWhatsAppChatState(actor, thread.conversation.id),
  ]);
  if (
    context === null
    || context.conversationId !== thread.conversation.id
    || context.studentCaseId !== thread.conversation.studentCaseId
  ) {
    throw new Error("V3 inbox is unavailable.");
  }
  const receiveOnly = conversationIsReceiveOnly(channelStatus.receiveOnly === true, thread.conversation.wahaSessionName);
  // События CRM (миграция 432) — с тем же окном, что у сообщений: от самого раннего загруженного, если выше есть ещё.
  const timelineFrom = thread.nextMessageCursor !== null ? thread.messages[0]?.createdAt ?? null : null;
  // Звонки — без окна: тот же запрос, что у опроса, иначе подписи разошлись бы. Ранние лента прячет сама; так же и заметки.
  const [stage, autoreplyAtNight, events, calls, notes] = await Promise.all([
    readStage(actor, context.canonicalLeadId),
    readAutoreplyAtNight(actor, thread.conversation.id, receiveOnly),
    readLeadTimelineEvents(actor, context.canonicalLeadId, timelineFrom),
    readInboxLeadCalls(actor, context.canonicalLeadId),
    readInboxLeadNotes(actor, context.canonicalLeadId),
  ]);
  const viaWazzup = thread.conversation.wahaSessionName === null;
  const channel = chatChannel(thread.conversation.subject);
  const channelState: InboxChannelStatus["channelState"] =
    wazzupChatChannelState(channel, channelStatus.channelState, isPlatformWazzupIngressEnabled());
  const chat: InboxChatModel = Object.freeze({
    messages: Object.freeze(thread.messages.map((message) => toInboxChatMessage(message, actor.membershipId, viaWazzup))),
    hasOlder: thread.nextMessageCursor !== null,
    attempts: Object.freeze(state.attempts.map((attempt) => toInboxChatAttempt(attempt, actor.membershipId))),
    latestInboundMessageId: state.latestInboundMessageId,
    replyAccess: replyAccessOf(actor, thread.conversation, state, channelState, channelStatus.receiveOnly === true, channelStatus.wazzupSend === true),
    stage,
    autoreplyAtNight,
    events,
    calls: toInboxCalls(calls, isStaffPreview(actor)),
    notes,
    noteComposer: context.canonicalLeadId !== null && !isStaffPreview(actor) && staffPresentationCan(actor, "sales.read")
      ? Object.freeze({ leadId: context.canonicalLeadId, requestId: randomUUID() })
      : null,
    ...(channel ? { channel } : {}),
    readAt,
    pulse: inboxChatSignature(state, calls),
  });
  return { context, channelStatus: { ...channelStatus, channelState }, chat };
}

/** Лента чата на карточке лида (владелец 26.12.2026): та же, что в «WhatsApp», без списка чатов. null — чат не открыть. */
export async function readLeadChat(actor: ActivePlatformActor, conversationId: string) {
  const transportRead = readPlatformWhatsAppTransport(actor);
  const presentationQueue = inboxPresentationQueue(actor);
  const thread = await getPlatformWhatsAppThread(actor, conversationId, { pageSize: MESSAGE_PAGE_SIZE });
  if (!thread || (presentationQueue !== undefined && thread.conversation.queue !== presentationQueue)) return null;
  const { chat } = await readThreadChat(
    actor,
    thread,
    readInboxChannelStatus(actor, transportRead, thread.conversation.wahaSessionName === "crm_primary"),
    new Date().toISOString(),
  );
  const attachmentContext = await readV3InboxMediaAttachmentContext(actor, {
    conversationId,
    studentCaseId: thread.conversation.studentCaseId,
    media: chat.messages.flatMap((message) => message.media),
  });
  return Object.freeze({ chat, attachmentContext });
}

export async function readInbox(
  actor: ActivePlatformActor,
  options: InboxReadOptions,
): Promise<InboxReadModel> {
  const presentationQueue = inboxPresentationQueue(actor);
  const tab: V3InboxTab = options.tab ?? "all";
  const filters: V3InboxHrefFilters = Object.freeze({
    query: options.query,
    sort: options.sort,
    tab,
  });
  const readAt = new Date().toISOString();
  // Без открытого чата состояние канала не зависит от очереди — читается
  // вместе с ней (план A, 16.10.2026); с открытым чатом — после него, как раньше.
  // Действующий путь (Wazzup или WAHA): одна функция чтения; null - не прочиталось, тогда как раньше (WAHA).
  const transportRead = readPlatformWhatsAppTransport(actor);
  const earlyChannelStatus = options.conversationId ? null : readInboxChannelStatus(actor, transportRead);
  earlyChannelStatus?.catch(() => {});
  const [queue, resolvedThread, foundHits] = await Promise.all([
    listPlatformConversations(actor, {
      cursor: options.queueCursor,
      pageSize: INBOX_PAGE_SIZE,
      query: options.query ?? undefined,
      unansweredFirst: options.sort === "unanswered",
      ...inboxTabListOptions(tab),
      ...(presentationQueue ? { queue: presentationQueue } : {}),
    }),
    options.conversationId
      ? getPlatformWhatsAppThread(actor, options.conversationId, {
          pageSize: MESSAGE_PAGE_SIZE,
        })
      : Promise.resolve(null),
    readMessageHits(actor, options, presentationQueue),
  ]);
  const messageHits = textOnlyHits(foundHits, queue.rows.map((row) => row.id));
  const thread =
    resolvedThread &&
    (presentationQueue === undefined ||
      resolvedThread.conversation.queue === presentationQueue)
      ? resolvedThread
      : null;

  let selected: InboxSelectedConversation | null = null;
  const channelStatusPromise = earlyChannelStatus
    ?? readInboxChannelStatus(actor, transportRead, !thread || thread.conversation.wahaSessionName === "crm_primary");
  // Name and number of every shown chat (278): one read beside the others.
  const contactsPromise = readWhatsAppContacts(actor, [
    ...queue.rows.map((row) => row.id),
    ...messageHits.map((hit) => hit.conversationId),
    ...(thread ? [thread.conversation.id] : []),
  ]);
  const lastMessagesPromise = readLastMessages(actor, queue.rows.map((row) => row.id));
  // Найденные по тексту сообщения идут без фото: только список и открытый чат.
  const avatarsPromise = readAvatarUrls(actor, [
    ...queue.rows.map((row) => row.id),
    ...(thread ? [thread.conversation.id] : []),
  ]);
  if (thread) {
    const [{ context, channelStatus, chat }, contacts, avatars] = await Promise.all([
      readThreadChat(actor, thread, channelStatusPromise, readAt),
      contactsPromise,
      avatarsPromise,
    ]);

    selected = Object.freeze({
      ...toInboxConversation(thread.conversation, options.queueCursor, filters, contacts.get(thread.conversation.id), undefined, readAt,
        avatars.get(thread.conversation.id)),
      channelState: channelStatus.channelState,
      canonicalContext: Object.freeze({
        leadId: context.canonicalLeadId,
        clientId: context.canonicalClientId,
        studentCaseId: thread.conversation.studentCaseId,
      }),
      chat,
    });
  }

  const [channelStatus, contacts, lastMessages, avatars] = await Promise.all([
    channelStatusPromise, contactsPromise, lastMessagesPromise, avatarsPromise,
  ]);
  return Object.freeze({
    view: Object.freeze({
      channelState: channelStatus.channelState,
      conversations: Object.freeze(
        queue.rows.map((summary) =>
          toInboxConversation(summary, options.queueCursor, filters, contacts.get(summary.id), lastMessages.get(summary.id), readAt,
            avatars.get(summary.id)),
        ),
      ),
      selected,
      messageHits: Object.freeze(messageHits.map((hit) => toInboxMessageHit(hit, filters, contacts.get(hit.conversationId)))),
      searchQuery: options.query,
      sort: options.sort,
      tab,
      // Другой порядок — снова с первой страницы; открытый чат остаётся открытым.
      sortHrefs: Object.freeze({
        newest: buildV3InboxHref({
          conversationId: selected?.id,
          filters: Object.freeze({ query: options.query, sort: "newest", tab }),
        }),
        unanswered: buildV3InboxHref({
          conversationId: selected?.id,
          filters: Object.freeze({ query: options.query, sort: "unanswered", tab }),
        }),
      }),
      // Другая вкладка — снова с первой страницы; поиск, порядок и открытый чат остаются. У куратора вкладок нет: в списке и так
      // только чаты его студентов, а «Мои» — это чаты, где он ответственный продажник.
      tabHrefs: staffWorksSales(actor) ? Object.freeze({
        all: buildV3InboxHref({ conversationId: selected?.id, filters: Object.freeze({ query: options.query, sort: options.sort, tab: "all" }) }),
        mine: buildV3InboxHref({ conversationId: selected?.id, filters: Object.freeze({ query: options.query, sort: options.sort, tab: "mine" }) }),
      }) : null,
      queueCurrentHref: buildV3InboxHref({
        queueCursor: options.queueCursor,
        filters,
      }),
      queueNewestHref: options.queueCursor
        ? buildV3InboxHref({ filters })
        : null,
      queueOlderHref: queue.nextCursor
        ? buildV3InboxHref({ queueCursor: queue.nextCursor, filters })
        : null,
      // The list is watched only on its newest page: an older page stays put.
      listPulse: options.queueCursor ? null : inboxListSignature(queue.rows),
    }),
  });
}

export type InboxOlderMessagesPage = Readonly<{
  messages: readonly InboxChatMessage[];
  hasOlder: boolean;
  /**
   * «В дело студента» for this page's attachments: the same reader as the
   * page's newest messages (role, active case, open slots), with request ids
   * for exactly these media. null — nothing on this page can be attached.
   */
  attachmentContext: V3InboxMediaAttachmentContext | null;
  /** События CRM с начала этой страницы (повторы с уже показанными ленте безразличны: ключи совпадают). */
  events: readonly LeadTimelineEvent[];
  /** Звонки от начала этой страницы до начала предыдущей; null — не читались. */
  calls: InboxCalls | null;
}>;

/**
 * «Показать ранее»: one older page of the selected chat, through the same
 * guards and queue filter as the page. null — the chat is not readable.
 */
export async function readInboxOlderMessages(
  actor: ActivePlatformActor,
  conversationId: string,
  cursor: PlatformConversationCursor,
): Promise<InboxOlderMessagesPage | null> {
  const presentationQueue = inboxPresentationQueue(actor);
  const thread = await getPlatformWhatsAppThread(actor, conversationId, { cursor, pageSize: MESSAGE_PAGE_SIZE });
  if (!thread || (presentationQueue !== undefined && thread.conversation.queue !== presentationQueue)) return null;
  const viaWazzup = thread.conversation.wahaSessionName === null;
  const messages = Object.freeze(thread.messages.map((message) => toInboxChatMessage(message, actor.membershipId, viaWazzup)));
  const attachmentContext = await readV3InboxMediaAttachmentContext(actor, {
    conversationId: thread.conversation.id,
    studentCaseId: thread.conversation.studentCaseId,
    media: messages.flatMap((message) => message.media),
  });
  const context = await getPlatformConversationCommandContext(actor, thread.conversation.id);
  const leadId = context?.canonicalLeadId ?? null;
  const [events, calls] = await Promise.all([
    readLeadTimelineEvents(actor, leadId, messages[0]?.createdAt ?? null),
    readInboxLeadCalls(actor, leadId, {
      since: thread.nextMessageCursor !== null ? messages[0]?.createdAt ?? null : null,
      until: cursor.sortAt,
    }),
  ]);
  return Object.freeze({
    messages,
    hasOlder: thread.nextMessageCursor !== null,
    attachmentContext,
    events,
    calls: toInboxCalls(calls, isStaffPreview(actor)),
  });
}

/** Звонки для опроса: лид чата и строки без записей. Сбой не останавливает опрос сообщений. */
async function readPulseCalls(actor: ActivePlatformActor, conversationId: string): Promise<LeadCallsState | null> {
  if (!staffPresentationCan(actor, "sales.read")) return null;
  try {
    const context = await getPlatformConversationCommandContext(actor, conversationId);
    return await readInboxLeadCalls(actor, context?.canonicalLeadId ?? null, undefined, { recordings: false });
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * The pulse of the open page: signatures of the list's newest page and of the
 * open chat — no text, no names. The browser compares them with what it shows
 * and refreshes the page only when one changed.
 */
export async function readInboxPulse(
  actor: ActivePlatformActor,
  options: Readonly<{ conversationId: string | null; query: string | null; list: boolean } & Pick<V3InboxHrefFilters, "sort"> & { tab?: V3InboxTab }>,
): Promise<Readonly<{ list: string | null; chat: string | null }> | null> {
  const presentationQueue = inboxPresentationQueue(actor);
  const [queue, thread, calls] = await Promise.all([
    options.list
      ? listPlatformConversations(actor, {
          pageSize: INBOX_PAGE_SIZE,
          query: options.query ?? undefined,
          unansweredFirst: options.sort === "unanswered",
          ...inboxTabListOptions(options.tab ?? "all"),
          ...(presentationQueue ? { queue: presentationQueue } : {}),
        })
      : Promise.resolve(null),
    options.conversationId
      ? getPlatformWhatsAppChatState(actor, options.conversationId)
      : Promise.resolve(null),
    options.conversationId ? readPulseCalls(actor, options.conversationId) : Promise.resolve(null),
  ]);
  return Object.freeze({
    list: queue ? inboxListSignature(queue.rows) : null,
    chat: thread ? inboxChatSignature(thread, calls) : null,
  });
}
