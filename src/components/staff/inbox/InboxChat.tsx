"use client";

import {
  startTransition,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

import { Icon } from "@/components/icons";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { showViewOnlyNotice, useViewOnly } from "@/components/staff/view-as/view-only";
import {
  reconcilePlatformWhatsAppSendAction,
  sendPlatformWhatsAppFileAction,
  sendPlatformWhatsAppMessageAction,
} from "@/lib/platform-provider-actions";
import { freshCallIds, mergeInboxCalls, type InboxCalls } from "@/lib/v3/inbox-calls";
import type { V3InboxSort, V3InboxTab } from "@/lib/v3/inbox-href";
import type { InboxNote } from "@/lib/v3/inbox-notes";
import { mergeLeadTimelineEvents, type LeadTimelineEvent } from "@/lib/v3/lead-timeline";
import type { V3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import { v3InboxCaptionWithoutPlaceholder } from "@/lib/v3/inbox-media-view";
import { loadQuickRepliesAction } from "@/lib/v3/inbox-quick-replies-actions";
import { quickReplyFileCaption, quickReplyText } from "@/lib/v3/quick-replies";
import { readQuickReplies } from "@/lib/v3/quick-replies-cache";
import type { SalesStageChip } from "@/lib/v3/stages";
import {
  AUTOREPLY_LABEL,
  CONNECTION_LOST_COPY,
  REPLY_ACCESS_COPY,
  SEND_REFUSAL_COPY,
  WHATSAPP_CHAT_PENDING_LIMIT,
  WHATSAPP_CHAT_QUEUED_RETRY_LIMIT,
  WHATSAPP_CHAT_TEXT_LIMIT,
  INSTAGRAM_CHAT_TEXT_LIMIT,
  channelCopy,
  autoreplyOnBehalf,
  chatTextLength,
  chatTime,
  holdFileSend,
  withAttachments,
  isRefusal,
  normalizeChatText,
  originWord,
  originWordFull,
  needsPress,
  outgoingBubbles,
  queuedRetryDelay,
  settledLocalSends,
  speakerPrefix,
  unresolvedLocalCount,
  type InboxChatAttempt,
  type InboxChatMessage,
  type InboxReplyAccess,
  type LocalChatSend,
  type OutgoingBubble,
  type WhatsAppChatSendResult,
  type WhatsAppChatSendStatus,
} from "@/lib/v3/whatsapp-chat";

import { appendChatDraft, chatStoreKey, readChatStore, useChatStore, writeChatStore } from "./chat-store";
import { InboxAiAssistant, type InboxAssistantConfig } from "./InboxAiAssistant";
import { LeadUnsortedContext } from "./lead-unsorted-context";
import { InboxComposer } from "./InboxComposer";
import { signalComposerInput } from "./inbox-typing-signal";
import { InboxMessageMedia } from "./InboxMessageMedia";
import { InboxAlbum } from "./InboxAlbum";
import { groupAlbums } from "./feed-albums";
import { MessageAck } from "./MessageAck";
import { InboxCallCard } from "./InboxCallCard";
import { InboxEventRow } from "./InboxEventRow";
import { InboxNoteCard } from "./InboxNoteCard";
import { InboxNotePanel, InboxNoteToggle } from "./InboxNoteDock";
import { feedEntries, newestFeedKey } from "./feed-entries";
import { useInboxPulse } from "./useInboxPulse";

/** Часы ленты: «не ушло» и «итог неизвестен» зависят от времени, а не только от сервера. */
const CLOCK_TICK_MS = 15_000;
/** Подкраска рамки поля после «Добавить в поле ответа» окна ИИ. */
const AI_ADDED_TINT_MS = 380;

export type InboxChatData = Readonly<{
  /** Этап лида: чату нужен только признак «Неразобранное» (лида никому не дали). */
  stage?: Pick<SalesStageChip, "unsorted"> | null;
  messages: readonly InboxChatMessage[];
  hasOlder: boolean;
  attempts: readonly InboxChatAttempt[];
  latestInboundMessageId: string | null;
  replyAccess: InboxReplyAccess;
  /** События CRM по лиду (миграция 432); нет — пусто. */
  events?: readonly LeadTimelineEvent[];
  /** Звонки лида; нет — не читались или телефония выключена. */
  calls?: InboxCalls | null;
  /** Заметки по лиду; нет лида или права — пусто. */
  notes?: readonly InboxNote[];
  /** Поле «Добавить заметку»; null — писать заметку здесь нельзя. */
  noteComposer?: Readonly<{ leadId: string; requestId: string; guardLeave?: boolean }> | null;
  /** Чат Instagram (472): ответ не длиннее 1000 знаков и без PDF. Помощник тот же, что в WhatsApp (476); автоответчика нет. */
  channel?: "instagram";
  readAt: string;
  pulse: string;
}>;

function compareMessages(left: InboxChatMessage, right: InboxChatMessage): number {
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function mergeMessages(
  known: readonly InboxChatMessage[],
  next: readonly InboxChatMessage[],
): readonly InboxChatMessage[] {
  const byId = new Map(known.map((message) => [message.id, message]));
  for (const message of next) byId.set(message.id, message);
  return Object.freeze([...byId.values()].sort(compareMessages));
}

/**
 * Контекст «В дело студента» страницы и подгруженных ранних страниц: слоты —
 * самые свежие, идентификаторы запросов — у каждого вложения свои.
 */
function mergeAttachmentContexts(
  base: V3InboxMediaAttachmentContext | null,
  older: V3InboxMediaAttachmentContext | null,
): V3InboxMediaAttachmentContext | null {
  if (!older) return base;
  if (!base) return older;
  if (base.conversationId !== older.conversationId || base.studentCaseId !== older.studentCaseId) return base;
  return Object.freeze({
    ...base,
    requestIdsByMediaId: Object.freeze({ ...older.requestIdsByMediaId, ...base.requestIdsByMediaId }),
  });
}

/**
 * Время, происхождение и отметка доставки в конце пузыря, как в WhatsApp: справа и на строке последних слов текста,
 * если помещается, иначе строкой ниже. Автор короткий («Айгерим С.»), полная фраза — в подсказке и у читалки.
 */
function MessageMeta({ message }: Readonly<{ message: InboxChatMessage }>) {
  const origin = originWord(message);
  const full = originWordFull(message);
  const title = message.origin === "autoreply" ? autoreplyOnBehalf(message.senderName) ?? undefined : full && full !== origin ? full : undefined;
  return (
    <span className="float-right ms-3 mt-1 inline-flex items-center gap-1.5 align-bottom t-meta text-fg-3">
      {origin ? <span title={title}>{origin}</span> : null}
      <time dateTime={message.createdAt} className="tabular-nums">{chatTime(message.createdAt)}</time>
      {message.inbound ? null : <MessageAck ack={message.ack} />}
    </span>
  );
}

function MessageBubble({
  message,
  attachmentContext,
}: Readonly<{ message: InboxChatMessage; attachmentContext: V3InboxMediaAttachmentContext | null }>) {
  // Метка «📎 Фото — откройте в WhatsApp продаж» нужна, пока вложения нет; с вложением остаётся подпись клиента.
  const caption = v3InboxCaptionWithoutPlaceholder(message.body, message.media.length > 0);
  return (
    <li
      className={`flex ${message.inbound ? "justify-start" : "justify-end"}`}
      data-testid="v3-inbox-message"
      data-direction={message.inbound ? "inbound" : "outbound"}
      data-origin={message.origin}
    >
      <div
        className={`flow-root min-w-0 max-w-[min(36rem,85%)] rounded-ctl px-3 py-2 ${
          message.inbound ? "border border-border bg-surface" : "bg-accent-weak"
        }`}
      >
        <span className="sr-only">{speakerPrefix(message)} </span>
        {caption !== "" ? (
          <p className="whitespace-pre-wrap break-words t-body-compact text-fg">{caption}<MessageMeta message={message} /></p>
        ) : null}
        <InboxMessageMedia items={message.media} inbound={message.inbound} attachmentContext={attachmentContext} />
        {caption === "" ? <MessageMeta message={message} /> : null}
      </div>
    </li>
  );
}

const textActionCls =
  "inline-flex min-h-11 items-center rounded-nav px-1.5 -mx-1.5 t-label text-fg underline decoration-fg-3 underline-offset-2 hover:decoration-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-wait disabled:text-fg-3";

/** Строка состояния под текстом отправки: слово и, если есть, одно действие в той же строке. */
function StatusRow({ tone, children, action, alert = false }: Readonly<{
  tone: "muted" | "warn" | "danger";
  children: ReactNode;
  action?: ReactNode;
  alert?: boolean;
}>) {
  const color = tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-fg-2";
  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-end gap-x-3 border-t border-current/15 pt-1 text-end">
      <p className={`t-body-compact ${color}`} role={alert ? "alert" : undefined}>{children}</p>
      {action}
    </div>
  );
}

function OutgoingStatus({
  bubble,
  canAct,
  checking,
  checkFailed,
  onCheck,
  onRetry,
  onReturn,
  instagram,
}: Readonly<{
  bubble: OutgoingBubble;
  canAct: boolean;
  checking: boolean;
  checkFailed: boolean;
  onCheck: () => void;
  onRetry: () => void;
  onReturn: () => void;
  instagram: boolean;
}>) {
  const time = chatTime(bubble.at);
  // Текст автоответа (P4) — не текст сотрудника: в поле его не возвращаем. Подпись PDF тоже: из поля она ушла бы словами
  // вместо файла — файл выбирают заново через «/»; отказанный до записи файл можно только убрать из ленты.
  const { isFile } = bubble;
  const returnAction = canAct && !bubble.autoreply && (!isFile || bubble.state === "refused")
    ? <button type="button" className={textActionCls} onClick={onReturn}>{isFile ? "Убрать" : "Вернуть текст в поле"}</button>
    : null;
  const retryAction = (label: string) => (
    <button type="button" className={textActionCls} aria-label={`${label}: сообщение от ${time}`} onClick={onRetry}>
      {label}
    </button>
  );
  if (bubble.state === "sending" || bubble.state === "queued" || bubble.state === "sent") {
    return (
      <p className="mt-0.5 flex items-center justify-end gap-1 t-meta text-fg-3" role="status">
        <Icon name={bubble.state === "sent" ? "check" : "clock"} size={12} className="shrink-0" />
        {bubble.state === "sending" ? "Отправляется…"
          : bubble.state === "sent" ? "отправлено"
            // Своя отправка ждёт, потому что выше есть ещё не ушедшая.
            : bubble.localRequestId ? "Ждёт очереди: выше сообщение, которое ещё не ушло" : "Ждёт очереди"}
      </p>
    );
  }
  if (bubble.state === "lost") {
    return (
      <StatusRow
        tone="danger"
        alert
        action={canAct && bubble.localRequestId
          ? <button type="button" className={textActionCls} onClick={onRetry}>Повторить</button>
          : null}
      >
        {CONNECTION_LOST_COPY}
      </StatusRow>
    );
  }
  if (bubble.state === "stalled" && bubble.autoreply) {
    // Автоответ записан, но не взят (впереди была отправка сотрудника): он не
    // уйдёт, и повторять его некому — чат он не держит.
    return <StatusRow tone="danger">Не ушло: автоответ не отправлен</StatusRow>;
  }
  if (bubble.state === "stalled") {
    // Записана, но никем не взята: действие автора оборвалось. Чат она не
    // держит; отправить её тем же запросом может только автор.
    const authorCanRetry = canAct && bubble.authorIsViewer && (bubble.localRequestId !== null || bubble.resend !== null);
    return (
      <StatusRow tone="danger" action={authorCanRetry ? retryAction("Повторить") : null}>
        {authorCanRetry ? "Не ушло: отправка прервалась" : "Не ушло: отправка прервалась — повторить может только автор"}
      </StatusRow>
    );
  }
  if (bubble.state === "stuck") {
    return (
      <StatusRow tone="danger" action={canAct && bubble.localRequestId ? retryAction("Повторить") : null}>
        Не ушло: очередь чата не освободилась
      </StatusRow>
    );
  }
  if (bubble.state === "refused") {
    return (
      <StatusRow tone="danger" alert action={returnAction}>
        {channelCopy((bubble.refusal && SEND_REFUSAL_COPY[bubble.refusal]) ?? "Сообщение не отправлено.", instagram)}
      </StatusRow>
    );
  }
  if (bubble.state === "rejected") {
    // Ссылку на файл готовим мы: такой отказ — не слово WhatsApp. До перечитывания ленты причина файла ещё неизвестна.
    const words = bubble.failureCode === "file_unavailable" ? "Не отправлено: не удалось подготовить файл. Выберите его заново через «/»"
      : isFile && !bubble.failureCode ? "Не отправлено" : "Не отправлено: WhatsApp отклонил сообщение";
    return <StatusRow tone="danger" action={returnAction}>{channelCopy(words, instagram)}</StatusRow>;
  }
  // unknown: проверка этой попытки без новой отправки. «Проверить» остаётся и
  // после «не найдено»: ранняя проверка может не увидеть сообщение, которое
  // WhatsApp ещё отправлял. Текст можно вернуть в поле только после проверки
  // не раньше чем через 5 минут после отправки — тогда сервер примет его снова.
  const checkAction = canAct && bubble.attemptId ? (
    <button
      type="button"
      className={textActionCls}
      disabled={checking}
      aria-label={`Проверить результат сообщения от ${time}`}
      onClick={onCheck}
    >
      Проверить
    </button>
  ) : null;
  const notFound = bubble.readback === "message_not_found";
  const failed = checkFailed && !checking;
  return (
    <StatusRow
      tone={failed ? "danger" : notFound ? "muted" : "warn"}
      alert={failed}
      action={notFound && bubble.readbackSettled && returnAction
        // Два действия переносятся вместе, а не по одному.
        ? <span className="inline-flex flex-wrap items-center justify-end gap-x-3">{checkAction}{returnAction}</span>
        : checkAction}
    >
      {checking ? "Проверяем…"
        : failed ? "Не удалось проверить — попробуйте позже."
          : notFound && bubble.readbackSettled ? channelCopy("В WhatsApp не найдено. Повторно не отправлялось", instagram)
            : notFound ? channelCopy("В WhatsApp пока не найдено — проверьте ещё раз через несколько минут", instagram)
              : "Результат неизвестен"}
    </StatusRow>
  );
}

function OutgoingBubbleRow(props: Readonly<{
  bubble: OutgoingBubble;
  canAct: boolean;
  checking: boolean;
  checkFailed: boolean;
  onCheck: () => void;
  onRetry: () => void;
  onReturn: () => void;
  instagram: boolean;
}>) {
  const { bubble } = props;
  const author = bubble.authorIsViewer ? "вы" : bubble.authorName ?? "сотрудник";
  const onBehalf = bubble.autoreply ? autoreplyOnBehalf(bubble.authorName) : null;
  return (
    <li className="flex justify-end" data-testid="v3-inbox-outgoing" data-state={bubble.state} data-origin={bubble.autoreply ? "autoreply" : "crm"}>
      <div className="min-w-0 max-w-[min(36rem,85%)] rounded-ctl bg-accent-weak px-3 py-2">
        <span className="sr-only">
          {bubble.autoreply ? `${AUTOREPLY_LABEL}${onBehalf ? `, ${onBehalf}` : ""}:` : bubble.authorIsViewer ? "Вы, из CRM:" : `${author}, из CRM:`}{" "}
        </span>
        <p className="whitespace-pre-wrap break-words t-body-compact text-fg">{bubble.text}</p>
        <p className="mt-1 flex flex-wrap items-center justify-end gap-x-1.5 t-meta text-fg-3">
          <time dateTime={bubble.at} className="tabular-nums">{chatTime(bubble.at)}</time>
          {bubble.autoreply
            ? <span title={onBehalf ?? undefined}>· {AUTOREPLY_LABEL}</span>
            : <span title={`из CRM, ${author}`}>· {bubble.authorIsViewer ? "вы" : shortPersonName(author)}</span>}
        </p>
        <OutgoingStatus {...props} />
      </div>
    </li>
  );
}

export function InboxChat({
  conversationId,
  person,
  chat,
  listPulse,
  searchQuery,
  sort,
  tab,
  storageScope,
  mediaAttachmentContext,
  assistant = null,
  composerTask = null,
}: Readonly<{
  conversationId: string;
  /** Подпись журнала для читалки: имя и номер, как их произносят («…, +996, скрыто, 12 46 64»). */
  person: string;
  chat: InboxChatData;
  listPulse: string | null;
  searchQuery: string | null;
  /** «Сортировка» списка: опрос читает его первую страницу в том же порядке. */
  sort: V3InboxSort;
  /** Вкладка очереди: опрос читает первую страницу той же вкладки. */
  tab: V3InboxTab;
  /** «организация:сотрудник» — черновики разных сотрудников не смешиваются. */
  storageScope: string;
  mediaAttachmentContext: V3InboxMediaAttachmentContext | null;
  /**
   * Окно ИИ (план ИИ-агента §12.1): капсула справа внизу ленты, свёрнуто по
   * умолчанию, карточка растёт из капсулы. Лежит над лентой и не закрывает
   * поле ответа; есть только там, где есть поле ответа. null — сотрудник не
   * из отдела продаж или просмотр роли.
   */
  assistant?: InboxAssistantConfig | null;
  /** Кнопка «Задача» рядом с «Заметка» (карточка лида); на странице чатов её нет. */
  composerTask?: ReactNode;
}>) {
  const router = useRouter();
  const fieldId = useId();
  const storeKey = chatStoreKey(storageScope, conversationId);
  const store = useChatStore(storeKey);
  // «Смотреть как»: очередь хранится под ключом просматриваемого сотрудника и сама повторяет неотвеченное. Под чужими
  // глазами в неё ничего не пишется и из неё ничего не уходит — иначе чужой текст ушёл бы клиенту при его входе.
  const viewOnly = useViewOnly();
  const viewport = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const nearBottom = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);

  // Сообщения, однажды показанные, остаются в ленте: новые сдвигают окно
  // последних 50, а «Показать ранее» добавляет более ранние.
  const [feed, setFeed] = useState(() => ({ source: chat.messages, known: chat.messages, hasOlder: chat.hasOlder, events: chat.events ?? [], calls: chat.calls ?? null }));
  if (feed.source !== chat.messages) {
    setFeed((previous) => ({
      source: chat.messages,
      known: mergeMessages(previous.known, chat.messages),
      hasOlder: previous.hasOlder,
      events: mergeLeadTimelineEvents(previous.events, chat.events ?? []),
      calls: mergeInboxCalls(previous.calls, chat.calls ?? null),
    }));
  }
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  // «В дело студента» у вложений из «Показать ранее»: их контекст приходит с
  // той же страницей сообщений.
  const [olderAttachments, setOlderAttachments] = useState<V3InboxMediaAttachmentContext | null>(null);
  const attachmentContext = useMemo(
    () => mergeAttachmentContexts(mediaAttachmentContext, olderAttachments),
    [mediaAttachmentContext, olderAttachments],
  );
  // Часы ленты идут, только пока есть отправка, состояние которой зависит от
  // времени; на сервере и при гидратации — момент чтения страницы.
  const [now, setNow] = useState(() => Date.parse(chat.readAt));
  const needsClock = chat.attempts.some((attempt) => attempt.status === "queued" || attempt.status === "prepared");
  useEffect(() => {
    if (!needsClock) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, CLOCK_TICK_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [needsClock]);
  const [notice, setNotice] = useState<WhatsAppChatSendStatus | null>(null);
  const [checking, setChecking] = useState<readonly string[]>([]);
  const [checkFailed, setCheckFailed] = useState<readonly string[]>([]);

  const canSend = chat.replyAccess === "allowed" || chat.replyAccess === "attention";
  // Чат Instagram (472): свой предел длины, без PDF и без ночного автоответчика.
  const instagram = chat.channel === "instagram";
  const textLimit = instagram ? INSTAGRAM_CHAT_TEXT_LIMIT : WHATSAPP_CHAT_TEXT_LIMIT;
  /** Строка поля ответа, куда окно ИИ ставит свою кнопку. */
  const [aiSlot, setAiSlot] = useState<HTMLElement | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const canAct = chat.replyAccess !== "no_permission" && chat.replyAccess !== "preview";
  const messageIds = useMemo(() => new Set(feed.known.map((message) => message.id)), [feed.known]);
  const inFlight = useMemo(() => new Set(store.inFlight), [store.inFlight]);
  const bubbles = useMemo(
    () => outgoingBubbles(chat.attempts, store.local, messageIds, inFlight, now, new Set(store.files)),
    [chat.attempts, store.local, store.files, messageIds, inFlight, now],
  );
  const entries = useMemo(
    () => feedEntries(feed.known, bubbles, feed.events, chat.readAt, feed.hasOlder, feed.calls?.calls, chat.notes),
    [feed.known, bubbles, feed.events, chat.readAt, feed.hasOlder, feed.calls, chat.notes],
  );
  // Пакет фото — одной записью ленты; «Новые сообщения» по-прежнему считаются по самим записям.
  const rows = useMemo(() => groupAlbums(entries), [entries]);
  const freshCalls = useMemo(() => freshCallIds(feed.calls?.calls ?? []), [feed.calls]);
  // События CRM и звонки не сообщения: «Новые сообщения» они не вызывают.
  const newestKey = newestFeedKey(entries);
  const [view, setView] = useState({ atBottom: true, seenNewest: newestKey });
  const showJump = !view.atBottom && newestKey !== view.seenNewest;

  const { stalled, resume } = useInboxPulse({
    conversationId,
    listPulse,
    chatPulse: chat.pulse,
    query: searchQuery,
    sort,
    tab,
    busy: store.inFlight.length > 0,
  });

  const refresh = useCallback(() => {
    startTransition(() => router.refresh());
  }, [router]);

  // Лента открывается на последнем сообщении; новое внизу видно сразу, если
  // сотрудник был внизу, иначе — «Новые сообщения ↓».
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    if (anchor.current) {
      node.scrollTop = node.scrollHeight - anchor.current.height + anchor.current.top;
      anchor.current = null;
      return;
    }
    if (nearBottom.current) node.scrollTop = node.scrollHeight;
  }, [entries]);

  // Отправки, итог которых уже показывает сервер, уходят из очереди браузера.
  useEffect(() => {
    const settled = settledLocalSends(store.local, chat.attempts, messageIds);
    if (settled.length === 0) return;
    const drop = new Set(settled);
    writeChatStore(storeKey, (previous) => ({ ...previous, local: previous.local.filter((item) => !drop.has(item.requestId)) }));
  }, [store.local, chat.attempts, messageIds, storeKey]);

  // PDF уходит только по нажатию в этом открытии чата: здесь requestId файлов, которые человек отправил сейчас.
  const pressed = useRef(new Set<string>());

  const apply = useCallback((requestId: string, outcome: WhatsAppChatSendResult) => {
    let held = false;
    writeChatStore(storeKey, (stored) => {
      let previous = stored;
      // PDF идёт только за подтверждённо ушедшим текстом; любой другой ответ возвращает файл к полю.
      const follower = previous.local.find((entry) => entry.after === requestId);
      if (follower && outcome.status === "sent") {
        previous = { ...previous, local: previous.local.map((entry) => entry === follower ? { ...entry, after: null } : entry) };
      } else if (follower) {
        held = true;
        previous = holdFileSend(previous, follower.requestId);
      }
      const item = previous.local.find((entry) => entry.requestId === requestId);
      const inFlightNext = previous.inFlight.filter((id) => id !== requestId);
      if (!item) return { ...previous, inFlight: inFlightNext };
      if (isRefusal(outcome.status)) {
        const local = previous.local.filter((entry) => entry.requestId !== requestId);
        // Отказ повтору: запись с сервера остаётся в ленте со своими кнопками, в поле ничего не подставляется.
        if (item.resent) return { ...previous, inFlight: inFlightNext, local };
        // На сервере записи нет: файл снова прикладывается к полю (кроме убранного из быстрых ответов) — перед теми, что шли за ним.
        if (item.file && outcome.status !== "file_gone") {
          return { ...previous, inFlight: inFlightNext, attachments: withAttachments([item.file], previous.attachments ?? []), local };
        }
        // Пустое поле получает текст обратно; подпись файла в поле не попадает никогда.
        if (!item.file && previous.draft.trim() === "") {
          return {
            ...previous,
            inFlight: inFlightNext,
            draft: item.text,
            local,
          };
        }
        return {
          ...previous,
          inFlight: inFlightNext,
          local: previous.local.map((entry) => entry.requestId === requestId
            ? { ...entry, state: "refused" as const, refusal: outcome.status } : entry),
        };
      }
      // «Ждёт очереди» браузер повторяет сам всё реже, а после
      // WHATSAPP_CHAT_QUEUED_RETRY_LIMIT ответов подряд — только по кнопке.
      const waiting = outcome.status === "queued" || outcome.status === "sending";
      const queuedAnswers = waiting ? item.queuedAnswers + 1 : 0;
      const state: LocalChatSend["state"] = outcome.status === "sent" ? "sent"
        : outcome.status === "unknown" ? "unknown"
          : outcome.status === "rejected" ? "rejected"
            : waiting ? (queuedAnswers >= WHATSAPP_CHAT_QUEUED_RETRY_LIMIT ? "stuck" : "queued") : "lost";
      return {
        ...previous,
        inFlight: inFlightNext,
        local: previous.local.map((entry) => entry.requestId === requestId
          ? { ...entry, state, queuedAnswers, messageId: outcome.messageId, attemptId: outcome.attemptId ?? entry.attemptId } : entry),
      };
    });
    if (isRefusal(outcome.status)) {
      setNotice(outcome.status);
      if (readChatStore(storeKey).draft !== "") requestAnimationFrame(() => textarea.current?.focus());
    } else if (held) setNotice("file_held");
    if (outcome.status !== "invalid" && outcome.status !== "forbidden") refresh();
  }, [refresh, storeKey]);

  // PDF, оставшийся с прошлого открытия чата, сам не уходит: не уходивший на сервер возвращается к полю, а про уходивший
  // сервер мог уже записать — его повторяет только кнопка, тем же requestId.
  useEffect(() => {
    if (viewOnly) return;
    // Так же — PDF, чей текст перед ним уже не отправляется: ждать ему некого.
    const left = store.local.filter((item) => (item.state === "sending" || item.state === "queued")
      && !store.inFlight.includes(item.requestId)
      && ((needsPress(item) && !pressed.current.has(item.requestId))
        || (Boolean(item.after) && !store.local.some((lead) => lead.requestId === item.after && lead.state === "sending"))));
    if (left.length === 0) return;
    writeChatStore(storeKey, (previous) => left.reduce((state, orphan) => (orphan.dispatched
      ? {
          ...state,
          local: state.local.map((item) => item.requestId === orphan.requestId
            ? { ...item, state: item.queuedAnswers > 0 ? "stuck" as const : "lost" as const } : item),
        }
      : holdFileSend(state, orphan.requestId)), previous));
  }, [store.local, store.inFlight, storeKey, viewOnly]);

  // Очередь браузера: по одному сообщению за раз, в порядке написания.
  useEffect(() => {
    if (viewOnly || !canSend || store.inFlight.length > 0) return;
    // Та, что ждёт нажатия или своего текста, не берётся и очередь за собой не держит.
    const next = store.local.find((item) => item.state === "sending" && !item.after
      && (!needsPress(item) || pressed.current.has(item.requestId)));
    if (!next) return;
    writeChatStore(storeKey, (previous) => ({
      ...previous,
      inFlight: [...previous.inFlight, next.requestId],
      local: previous.local.map((item) => (item.requestId === next.requestId ? { ...item, dispatched: true } : item)),
    }));
    void (async () => {
      let outcome: WhatsAppChatSendResult;
      try {
        const click = { conversationId, sourceMessageId: next.sourceMessageId, requestId: next.requestId };
        outcome = next.file
          ? await sendPlatformWhatsAppFileAction({ ...click, nodeId: next.file.nodeId })
          : await sendPlatformWhatsAppMessageAction({ ...click, text: next.text });
      } catch {
        outcome = { status: "unavailable", workItemId: null, attemptId: null, messageId: null };
      }
      apply(next.requestId, outcome);
    })();
  }, [store.local, store.inFlight, canSend, conversationId, storeKey, apply, viewOnly]);

  // Сообщение, которое очередь чата ещё держит, спрашивается снова тем же
  // запросом: через 5, 10, 20, затем 30 с.
  useEffect(() => {
    if (viewOnly || !canSend || store.inFlight.length > 0) return;
    const waiting = store.local.filter((item) => item.state === "queued");
    if (waiting.length === 0) return;
    const delay = queuedRetryDelay(Math.min(...waiting.map((item) => item.queuedAnswers)));
    const timer = setTimeout(() => {
      writeChatStore(storeKey, (previous) => ({
        ...previous,
        local: previous.local.map((item) => (item.state === "queued" ? { ...item, state: "sending" as const } : item)),
      }));
    }, delay);
    return () => clearTimeout(timer);
  }, [store.local, store.inFlight, canSend, storeKey, viewOnly]);

  function send() {
    const text = normalizeChatText(store.draft);
    const attachments = store.attachments ?? [];
    const sourceMessageId = chat.latestInboundMessageId;
    if ((!text && attachments.length === 0) || chatTextLength(text) > textLimit || sourceMessageId === null) return;
    if (unresolvedLocalCount(store.local) >= WHATSAPP_CHAT_PENDING_LIMIT) return;
    if (viewOnly) {
      showViewOnlyNotice();
      return;
    }
    const item = (body: string, attachment: LocalChatSend["file"]): LocalChatSend => ({
      requestId: crypto.randomUUID(),
      text: body,
      file: attachment,
      sourceMessageId,
      createdAt: new Date().toISOString(),
      state: "sending",
      messageId: null,
      attemptId: null,
      refusal: null,
      queuedAnswers: 0,
    });
    // Текст и каждый файл — отдельные сообщения WhatsApp: сначала написанное, каждый следующий файл — только когда
    // предыдущее сообщение подтверждённо ушло.
    const items: LocalChatSend[] = text ? [item(text, null)] : [];
    for (const file of attachments) {
      const attached = { ...item(quickReplyFileCaption(file.title, file.pack), file), after: items.at(-1)?.requestId ?? null };
      pressed.current.add(attached.requestId);
      items.push(attached);
    }
    const sentFiles = items.flatMap((entry) => (entry.file ? [entry.requestId] : []));
    setNotice(null);
    nearBottom.current = true;
    writeChatStore(storeKey, (previous) => ({
      ...previous,
      draft: "",
      attachments: [],
      local: [...previous.local, ...items],
      files: sentFiles.length ? [...(previous.files ?? []), ...sentFiles].slice(-60) : previous.files,
    }));
    textarea.current?.focus();
  }

  function returnText({ text, isFile, localRequestId: requestId }: OutgoingBubble) {
    if (!isFile) appendChatDraft(storeKey, text);
    if (requestId) {
      writeChatStore(storeKey, (previous) => ({
        ...previous,
        local: previous.local.filter((item) => item.requestId !== requestId),
      }));
    }
    setNotice(null);
    requestAnimationFrame(() => textarea.current?.focus());
  }

  /**
   * «Добавить в поле ответа» окна ИИ: к написанному, фокус — в конец поля, рамка
   * поля на 380 мс подкрашивается (ai-agent.css, только без reduced motion);
   * ничего не отправляется.
   */
  const [aiAdded, setAiAdded] = useState(0);
  useEffect(() => {
    if (!aiAdded) return;
    const timer = setTimeout(() => setAiAdded(0), AI_ADDED_TINT_MS);
    return () => clearTimeout(timer);
  }, [aiAdded]);
  const focusFieldEnd = useCallback(() => {
    requestAnimationFrame(() => {
      const field = textarea.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  }, []);
  const insertFromAssistant = useCallback((text: string) => {
    appendChatDraft(storeKey, text);
    setNotice(null);
    setAiAdded((value) => value + 1);
    focusFieldEnd();
  }, [focusFieldEnd, storeKey]);

  // Пакет, который предложил помощник: тот же список, что у «/», файлы только прикладываются.
  // Ответ мог сохранить коллега: пакет показывается, только если он есть в списке этого сотрудника.
  // В Instagram уходит только текст: пакет из одних файлов там не предлагаем.
  const hasPackage = useCallback(async (id: string) => (await readQuickReplies(loadQuickRepliesAction))
    .some((reply) => reply.id === id && (!instagram || reply.body.trim() !== "")), [instagram]);
  const insertPackageFromAssistant = useCallback(async (id: string) => {
    const reply = (await readQuickReplies(loadQuickRepliesAction)).find((item) => item.id === id);
    const text = reply ? (instagram ? reply.body : quickReplyText(reply)).trim() : "";
    const files = instagram ? [] : (reply?.files ?? []).map((file) => ({ nodeId: file.id, title: file.name, pack: reply!.title }));
    if (!text && files.length === 0) return false;
    if (files.length > 0) writeChatStore(storeKey, (previous) => ({ ...previous, attachments: withAttachments(previous.attachments ?? [], files) }));
    // Без текста поле всё равно получает фокус: окно сворачивается, и он бы потерялся.
    if (text) insertFromAssistant(text);
    else focusFieldEnd();
    return true;
  }, [focusFieldEnd, insertFromAssistant, instagram, storeKey]);

  function retry(requestId: string) {
    pressed.current.add(requestId);
    writeChatStore(storeKey, (previous) => ({
      ...previous,
      local: previous.local.map((item) => (item.requestId === requestId
        ? { ...item, state: "sending" as const, queuedAnswers: 0 } : item)),
    }));
  }

  /**
   * Повтор записанной сервером отправки автором с любого устройства: тот же
   * запрос, тот же текст и то же сообщение клиента — сервер воспроизводит
   * записанное и не создаёт второй отправки.
   */
  function retryBubble(bubble: OutgoingBubble) {
    if (viewOnly) {
      showViewOnlyNotice();
      return;
    }
    if (bubble.localRequestId) {
      retry(bubble.localRequestId);
      return;
    }
    const resend = bubble.resend;
    if (!resend) return;
    pressed.current.add(resend.requestId);
    writeChatStore(storeKey, (previous) => (previous.local.some((item) => item.requestId === resend.requestId) ? previous : {
      ...previous,
      local: [...previous.local, {
        requestId: resend.requestId,
        text: bubble.text,
        sourceMessageId: resend.sourceMessageId,
        createdAt: bubble.at,
        state: "sending" as const,
        messageId: null,
        attemptId: bubble.attemptId,
        refusal: null,
        queuedAnswers: 0,
        dispatched: true,
        resent: true,
      }],
    }));
  }

  async function check(attemptId: string) {
    setChecking((previous) => [...previous, attemptId]);
    setCheckFailed((previous) => previous.filter((id) => id !== attemptId));
    let status: string;
    try {
      ({ status } = await reconcilePlatformWhatsAppSendAction({
        conversationId,
        attemptId,
        requestId: crypto.randomUUID(),
      }));
    } catch {
      status = "unavailable";
    }
    setChecking((previous) => previous.filter((id) => id !== attemptId));
    if (status === "confirmed" || status === "not_found" || status === "already_completed") refresh();
    else setCheckFailed((previous) => [...previous, attemptId]);
  }

  async function loadOlder() {
    const oldest = feed.known[0];
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    setOlderFailed(false);
    const node = viewport.current;
    try {
      const params = new URLSearchParams({ before_at: oldest.createdAt, before_id: oldest.id });
      const response = await fetch(`/api/v3/inbox/conversations/${conversationId}/messages?${params.toString()}`, {
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("older_unavailable");
      const body = await response.json() as {
        messages: InboxChatMessage[];
        hasOlder: boolean;
        attachmentContext?: V3InboxMediaAttachmentContext | null;
        events?: LeadTimelineEvent[];
        calls?: InboxCalls | null;
      };
      if (!Array.isArray(body.messages) || typeof body.hasOlder !== "boolean") throw new Error("older_unavailable");
      if (node) anchor.current = { height: node.scrollHeight, top: node.scrollTop };
      setFeed((previous) => ({ ...previous, known: mergeMessages(previous.known, body.messages), hasOlder: body.hasOlder, events: mergeLeadTimelineEvents(previous.events, Array.isArray(body.events) ? body.events : []), calls: mergeInboxCalls(previous.calls, body.calls ?? null) }));
      const older = body.attachmentContext ?? null;
      if (older && older.conversationId === conversationId) {
        setOlderAttachments((previous) => mergeAttachmentContexts(previous, older));
      }
    } catch {
      setOlderFailed(true);
    } finally {
      setLoadingOlder(false);
    }
  }

  function onScroll() {
    const node = viewport.current;
    if (!node) return;
    const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    nearBottom.current = atBottom;
    if (atBottom) {
      if (!view.atBottom || view.seenNewest !== newestKey) setView({ atBottom: true, seenNewest: newestKey });
    } else if (view.atBottom) {
      setView((previous) => ({ ...previous, atBottom: false }));
    }
  }

  function jumpToNewest() {
    const node = viewport.current;
    if (!node) return;
    nearBottom.current = true;
    node.scrollTo({ top: node.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  const unresolved = unresolvedLocalCount(store.local);
  const blocked = unresolved >= WHATSAPP_CHAT_PENDING_LIMIT;
  const filesInTransit = store.local.some((item) => item.file && (item.state === "sending" || item.state === "queued"));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="v3-inbox-chat">
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={viewport}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label={`Переписка: ${person}`}
          tabIndex={0}
          onScroll={onScroll}
          className="v3-inbox-feed min-h-0 flex-1 overflow-y-auto overscroll-contain bg-bg px-3 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring @2xl:px-5"
        >
          {feed.hasOlder ? (
            <div className="mb-3 flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={() => void loadOlder()}
                disabled={loadingOlder}
                className="inline-flex min-h-11 items-center rounded-ctl border border-border bg-surface px-3 t-label text-fg-2 hover:text-fg disabled:cursor-wait disabled:text-fg-3"
                data-testid="v3-inbox-messages-older"
              >
                {loadingOlder ? "Загружаем…" : "Показать ранее"}
              </button>
              {olderFailed ? <p role="alert" className="t-body-compact text-danger">Ранние сообщения не загрузились. Повторите.</p> : null}
            </div>
          ) : null}
          <ol className="flex flex-col gap-2" aria-label="Сообщения" data-testid="v3-inbox-messages">
            {rows.map((entry) => {
              if (entry.kind === "album") {
                return (
                  <InboxAlbum
                    key={entry.key}
                    album={entry}
                    attachmentContext={attachmentContext}
                    readAt={chat.readAt}
                    busy={store.inFlight.length > 0}
                    renderStatus={(bubble) => (
                      <OutgoingStatus
                        bubble={bubble}
                        canAct={canAct}
                        checking={bubble.attemptId !== null && checking.includes(bubble.attemptId)}
                        checkFailed={bubble.attemptId !== null && checkFailed.includes(bubble.attemptId)}
                        onCheck={() => { if (bubble.attemptId) void check(bubble.attemptId); }}
                        onRetry={() => retryBubble(bubble)}
                        onReturn={() => returnText(bubble)}
                        instagram={instagram}
                      />
                    )}
                  />
                );
              }
              if (entry.kind === "day") {
                return (
                  <li key={entry.key} className="my-2 flex justify-center" aria-hidden="false">
                    <span className="rounded-card bg-surface-2 px-3 py-1 t-meta text-fg-3">{entry.label}</span>
                  </li>
                );
              }
              if (entry.kind === "event") return <InboxEventRow key={entry.key} event={entry.event} />;
              if (entry.kind === "note") return <InboxNoteCard key={entry.key} note={entry.note} />;
              if (entry.kind === "call") {
                return <InboxCallCard key={entry.key} call={entry.call} readAt={chat.readAt} defaultOpen={freshCalls.has(entry.call.callId)} />;
              }
              if (entry.kind === "message") {
                return <MessageBubble key={entry.key} message={entry.message} attachmentContext={attachmentContext} />;
              }
              const bubble = entry.bubble;
              return (
                <OutgoingBubbleRow
                  key={entry.key}
                  bubble={bubble}
                  canAct={canAct}
                  checking={bubble.attemptId !== null && checking.includes(bubble.attemptId)}
                  checkFailed={bubble.attemptId !== null && checkFailed.includes(bubble.attemptId)}
                  onCheck={() => { if (bubble.attemptId) void check(bubble.attemptId); }}
                  onRetry={() => retryBubble(bubble)}
                  onReturn={() => returnText(bubble)}
                  instagram={instagram}
                />
              );
            })}
            {entries.length === 0 ? (
              <li className="py-10 text-center t-body-compact text-fg-3">В этой переписке пока нет сообщений.</li>
            ) : null}
          </ol>
        </div>
        {showJump ? (
          <button
            type="button"
            onClick={jumpToNewest}
            className="v3-raised absolute bottom-3 left-1/2 inline-flex min-h-11 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-surface px-4 t-label text-fg hover:bg-surface-2"
          >
            Новые сообщения
            <Icon name="chevron-down" size={16} className="shrink-0" />
          </button>
        ) : null}
        {assistant && canSend ? (
          <LeadUnsortedContext.Provider value={chat.stage?.unsorted === true}>
            <InboxAiAssistant
              conversationId={conversationId}
              latestInboundMessageId={chat.latestInboundMessageId}
              config={assistant}
              autoreply={!instagram}
              triggerSlot={aiSlot}
              fieldHasText={store.draft.trim() !== ""}
              fieldHasFiles={(store.attachments ?? []).length > 0}
              onInsert={insertFromAssistant}
              onInsertPackage={insertPackageFromAssistant}
              onHasPackage={hasPackage}
            />
          </LeadUnsortedContext.Provider>
        ) : null}
      </div>
      {stalled ? (
        <p className="flex shrink-0 flex-wrap items-center gap-x-2 border-t border-border bg-surface px-4 py-1.5 t-body-compact text-fg-2" role="status">
          Новые сообщения не загружаются ·
          <button type="button" className={textActionCls} onClick={resume}>Обновить</button>
        </p>
      ) : null}
      {feed.calls?.status === "unavailable" ? (
        <p className="shrink-0 border-t border-border bg-surface px-4 py-1.5 t-body-compact text-fg-2" role="status" data-testid="v3-inbox-calls-unavailable">
          Звонки не загрузились
        </p>
      ) : null}
      {chat.noteComposer && noteOpen ? <InboxNotePanel {...chat.noteComposer} /> : null}
      {(chat.noteComposer || composerTask) && !canSend ? (
        <div className="flex shrink-0 gap-1 border-t border-border bg-surface px-2" data-testid="v3-inbox-note-row">
          {chat.noteComposer ? <InboxNoteToggle open={noteOpen} onToggle={() => setNoteOpen((value) => !value)} /> : null}
          {composerTask}
        </div>
      ) : null}
      {canSend ? (
        <InboxComposer
          fieldId={fieldId}
          value={store.draft}
          onChange={(value) => {
            if (notice) setNotice(null);
            signalComposerInput(conversationId, value.trim() !== "");
            writeChatStore(storeKey, (previous) => ({ ...previous, draft: value }));
          }}
          files={store.attachments}
          onFilesChange={(attachments) => {
            if (notice) setNotice(null);
            writeChatStore(storeKey, (previous) => ({ ...previous, attachments }));
          }}
          onSend={send}
          blocked={blocked}
          textareaRef={textarea}
          aiAdded={aiAdded > 0}
          aiSlotRef={assistant ? setAiSlot : undefined}
          noteToggle={chat.noteComposer || composerTask ? <>
            {chat.noteComposer ? <InboxNoteToggle open={noteOpen} onToggle={() => setNoteOpen((value) => !value)} /> : null}
            {composerTask}
          </> : null}
          stackNarrow={Boolean(composerTask)}
          instagram={instagram}
          disabled={chat.replyAccess === "attention"}
        >
          {chat.replyAccess === "attention" ? (
            <p className="mb-2 flex items-center gap-1.5 t-body-compact text-warn">
              <Icon name="alert" size={16} className="shrink-0" />
              {REPLY_ACCESS_COPY.attention}
            </p>
          ) : null}
          {notice && SEND_REFUSAL_COPY[notice] ? (
            <p className="mb-2 t-body-compact text-danger" role="alert">{channelCopy(SEND_REFUSAL_COPY[notice], instagram)}</p>
          ) : null}
          {filesInTransit ? (
            <p className="mb-2 t-body-compact text-fg-2" role="status">Файлы ещё уходят — не переключайте чат, пока не уйдут.</p>
          ) : blocked ? (
            <p className="mb-2 t-body-compact text-fg-2" role="status">
              Три сообщения ещё в пути — следующее можно отправить, когда уйдёт первое.
            </p>
          ) : null}
          {store.storageError ? (
            <p className="mb-2 t-body-compact text-fg-3">Браузер не сохраняет черновик — не закрывайте вкладку до отправки.</p>
          ) : null}
        </InboxComposer>
      ) : (
        <p
          className="shrink-0 border-t border-border bg-surface px-4 py-3 t-body-compact text-fg-2"
          data-testid="v3-inbox-reply-unavailable"
          data-reason={chat.replyAccess}
        >
          {REPLY_ACCESS_COPY[chat.replyAccess as Exclude<InboxReplyAccess, "allowed">]}
        </p>
      )}
    </div>
  );
}
