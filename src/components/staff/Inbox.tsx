import Link from "next/link";

import { Icon } from "@/components/icons";
import { StageChip } from "@/components/staff/blocks/StatusChip";
import type { InboxAssistantConfig } from "@/components/staff/inbox/InboxAiAssistant";
import { InboxChat, type InboxChatData } from "@/components/staff/inbox/InboxChat";
import { InboxListPulse } from "@/components/staff/inbox/InboxListPulse";
import { Pill } from "@/components/staff/Pill";
import { FilterMenu } from "@/components/staff/queue/FilterMenu";
import { QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { DialButton } from "@/components/staff/telephony/DialButton";
import type { V3InboxSort, V3InboxTab } from "@/lib/v3/inbox-href";
import type { InboxMessageHit } from "@/lib/v3/inbox-search";
import type { InboxLastMessage } from "@/lib/v3/whatsapp-chat";
import type { V3InboxMediaAttachmentContext } from "@/lib/v3/inbox-media";
import type { DialOptions } from "@/lib/v3/telephony-dial";
import type { StagePhase } from "@/lib/v3/stages";

export type InboxCanonicalContext = Readonly<{
  leadId: string | null;
  clientId: string | null;
  studentCaseId: string | null;
}>;

export type InboxConversation = Readonly<{
  id: string;
  /**
   * Имя из профиля WhatsApp (или набранное сотрудником), без имени —
   * «WhatsApp»; без номера (не WhatsApp-чат, номер неизвестен) — тема чата.
   */
  person: string;
  /** Полный «+996 555 12 46 64» (416); ответ базы до 416 — маска «+996 ••• 12 46 64» (278). Instagram — «Instagram @ник». */
  phone: string | null;
  /** Чат Instagram через тот же Wazzup (472): значок в списке, ответ без PDF; помощник тот же (476), автоответчика нет. */
  channel?: "instagram";
  /** Фото собеседника: адрес своего маршрута с версией (27.12.2026). Ключа нет — фото не сохранено, рисуется значок человека. */
  avatarUrl?: string;
  /** Kept for server command scope; intentionally not rendered as a raw role. */
  queue: "sales" | "admissions";
  /** Kept in the model; intentionally omitted while it adds no operator decision. */
  status: "open" | "closed";
  updatedAt: string;
  /** Время для строки списка: «13:40», «Вчера», «05.10». */
  listTime: string;
  /** Начало последнего сообщения; null — не прочиталось или чат пуст. */
  lastMessage: InboxLastMessage | null;
  waitingSince: string | null;
  /** Время первого неотвеченного сообщения (ISO): из него бейдж «Ждёт ответа» считает срок и цвет в браузере. */
  waitingSinceIso: string | null;
  awaitingReplyFor: string | null;
  href: string;
}>;

/** Чат открытой переписки (решение владельца 06.10.2026, миграция 266). */
export type InboxChatModel = InboxChatData & Readonly<{
  /** Этап лида словами доски; null — лида нет или его не прочитать. */
  stage: Readonly<{ label: string; phase: StagePhase | null }> | null;
  /** Ночью в этом чате по-настоящему отвечает автоответчик (P4); нет данных — false. */
  autoreplyAtNight?: boolean;
}>;

export type InboxSelectedConversation = InboxConversation &
  Readonly<{
    /**
     * `not_connected` — сессии WhatsApp для CRM нет вовсе; `unknown` — диалог
     * из прежней сессии, о которой CRM состояния не знает, либо «работает»
     * у Wazzup, но отметка старше 15 минут (таймер не подтвердил); `intake_off` —
     * сессия работает, но приём сообщений выключен на сервере.
     */
    channelState: "ready" | "attention" | "not_connected" | "unknown" | "unavailable" | "intake_off";
    canonicalContext: InboxCanonicalContext;
    chat: InboxChatModel;
  }>;

export type InboxView = Readonly<{
  conversations: readonly InboxConversation[];
  selected: InboxSelectedConversation | null;
  queueCurrentHref: string;
  queueNewestHref: string | null;
  queueOlderHref: string | null;
  searchQuery: string | null;
  /** «Сортировка»: «Сначала новые» (по умолчанию) или «Неотвеченные». */
  sort: V3InboxSort;
  /** Вкладка очереди: «Все» (по умолчанию) или «Мои». */
  tab: V3InboxTab;
  /** Ссылки вкладок: с первой страницы, с тем же поиском, порядком и открытым чатом; null — вкладок нет (куратор). */
  tabHrefs: Readonly<Record<V3InboxTab, string>> | null;
  /** Ссылки обоих порядков: с первой страницы, с тем же поиском и открытым чатом. */
  sortHrefs: Readonly<Record<V3InboxSort, string>>;
  channelState: InboxSelectedConversation["channelState"];
  /** Подпись первой страницы списка для опроса; null — открыта более ранняя страница. */
  listPulse: string | null;
  /** «Найдено в сообщениях» (431): чаты, найденные только по тексту; нет поиска или совпадений — пусто. */
  messageHits?: readonly InboxMessageHit[];
}>;

/**
 * Исправный WhatsApp не подписывается: строку о подключении и времени
 * последней проверки владелец убрал 07.10.2026 («уберем давай это»). Беда —
 * не подключён, приём выключен, состояние не прочитать — видна всегда.
 */
export function channelWarning(
  state: InboxSelectedConversation["channelState"],
): string | null {
  if (state === "ready") return null;
  if (state === "intake_off") return "Приём сообщений выключен на сервере";
  if (state === "attention") return "WhatsApp требует проверки";
  if (state === "unavailable") return "Не удалось получить состояние WhatsApp";
  if (state === "not_connected") return "WhatsApp не подключён к CRM";
  return "Состояние WhatsApp не подтверждено";
}

/** Номер для читалки: «+996, скрыто, 12 46 64» вместо трёх «bullet». */
export function spokenPhone(phone: string): string {
  return phone.replace(" ••• ", ", скрыто, ");
}

export function ContactPhone({ phone, className }: Readonly<{ phone: string; className: string }>) {
  return (
    <span className={className} data-testid="v3-inbox-contact-phone">
      <span aria-hidden="true">{phone}</span>
      <span className="sr-only">{spokenPhone(phone)}</span>
    </span>
  );
}

/**
 * WhatsApp не подключён и диалогов нет: вместо статуса, поиска и пустого
 * списка — одно честное состояние. Ссылку на Настройки видит только
 * Администратор (`settingsHref`), остальным подключать нечем.
 */
export function inboxNotConnected(view: InboxView): boolean {
  return view.channelState === "not_connected"
    && view.selected === null
    && view.conversations.length === 0
    && !view.searchQuery
    && view.queueNewestHref === null;
}

/** Варианты «Сортировки» — слова владельца (08.10.2026). */
export const SORT_OPTIONS: readonly Readonly<{ sort: V3InboxSort; label: string; valueLabel: string }>[] = [
  { sort: "newest", label: "Сначала новые", valueLabel: "сначала новые" },
  { sort: "unanswered", label: "Неотвеченные", valueLabel: "неотвеченные" },
];

/**
 * «Продажи → WhatsApp» — чат как WhatsApp Web (решение владельца 06.10.2026):
 * слева список диалогов с поиском и «Сортировкой» («Сначала новые» — всегда
 * при входе в раздел; «Неотвеченные» — сначала диалоги, где клиент написал
 * последним, затем остальные; 08.10.2026), справа лента
 * открытого диалога и поле ответа внизу. Прежнего блока «Ответ и отправка»
 * (ИИ-черновик, подтверждение одной отправки) и панели синхронизации с
 * внешней CRM здесь больше нет. На телефоне — один слой: список, затем чат с
 * «Назад».
 */
export function Inbox({
  view,
  profileHref,
  profileLabel = "Открыть профиль",
  settingsHref = null,
  storageScope,
  mediaAttachmentContext = null,
  assistant = null,
  dial = null,
}: Readonly<{
  view: InboxView;
  profileHref: string | null;
  /** «Карточка лида» или «Открыть дело» — по тому, куда ведёт ссылка. */
  profileLabel?: string;
  /** Только Администратору вне просмотра роли. */
  settingsHref?: string | null;
  /** «организация:сотрудник» — черновики и очередь отправки этого сотрудника. */
  storageScope: string;
  mediaAttachmentContext?: V3InboxMediaAttachmentContext | null;
  /** Окно ИИ «Помочь с ответом» (план ИИ-агента §12.1): null — сотрудник не из отдела продаж или просмотр роли. */
  assistant?: InboxAssistantConfig | null;
  /**
   * «Позвонить» («Телефония Beeline KG», T7): `ready` — кнопка в шапке диалога с привязанным
   * лидом; номер в шапке остаётся маской, набор получает идентификатор лида. Нет — кнопки нет.
   */
  dial?: DialOptions | null;
}>) {
  const open = view.selected;
  const listWarning = channelWarning(view.channelState);
  const openWarning = open ? channelWarning(open.channelState) : null;
  // Два чата без имени («WhatsApp») различает только номер — и для читалки.
  const spokenTitle = open ? `${open.person}${open.phone ? `, ${spokenPhone(open.phone)}` : ""}` : "";
  const hasConversations = view.conversations.length > 0;
  // Пустая правая часть — не тупик: первый ждущий ответа диалог страницы; «Все ответы даны» — только когда
  // страница и есть весь список (нет ни других страниц, ни поиска) и канал исправен: при выключенном приёме,
  // непрочитанном состоянии или потерянной связи «всё отвечено» было бы успокаивающей неправдой.
  const nextWaiting = view.conversations.find((conversation) => conversation.waitingSince) ?? null;
  const wholeListRead = view.channelState === "ready"
    && !view.queueOlderHref && !view.queueNewestHref && !view.searchQuery;
  // «Сортировка» не фильтр: она меняет порядок, а не состав списка.
  const hasFilters = Boolean(view.searchQuery);
  if (inboxNotConnected(view)) {
    return (
      <section
        className="rounded-card border border-border bg-surface px-4 py-10 sm:px-6"
        data-testid="v3-inbox-not-connected"
        data-source="supabase-platform"
      >
        {/* Тому, кто подключает (есть «Открыть настройки»), — к нему; остальным — кто это сделает (чек-лист 23.11:
            Администратор читал про себя в третьем лице). */}
        <h2 className="t-section text-fg">{settingsHref ? "WhatsApp не подключён — подключите в настройках" : "WhatsApp не подключён к CRM — подключает Администратор"}</h2>
        {settingsHref ? (
          <Link
            href={settingsHref}
            className={`${QUEUE_SECONDARY} mt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring`}
            data-testid="v3-inbox-settings"
          >
            Открыть настройки
          </Link>
        ) : null}
      </section>
    );
  }
  const emptyTitle = view.queueNewestHref
    ? "На этой странице диалогов нет"
    : hasFilters
      ? "По выбранным условиям диалогов нет"
      : "Пока нет доступных диалогов";

  return (
    <div
      className={`v3-inbox grid min-h-0 flex-1 overflow-hidden rounded-card border border-border bg-surface ${
        open || hasConversations ? "@4xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]" : ""
      }`}
      data-testid="v3-inbox"
      data-source="supabase-platform"
      data-inbox-open={open ? "" : undefined}
    >
      <section
        aria-label="Диалоги"
        className={`flex min-h-0 min-w-0 flex-col border-border @4xl:border-e ${
          open ? "hidden @4xl:flex" : ""
        }`}
      >
        {!open && listWarning ? (
          <div
            className="border-b border-border bg-warn-weak px-4 py-3"
            role="status"
            data-testid="v3-inbox-channel-status"
          >
            <p className="t-body-compact text-warn">{listWarning}</p>
          </div>
        ) : null}
        {!open ? (
          <InboxListPulse listPulse={view.listPulse} searchQuery={view.searchQuery} sort={view.sort} tab={view.tab} />
        ) : null}
        <div className="border-b border-border p-3">
          <form action="/inbox" method="get" role="search">
            {view.sort === "unanswered" ? (
              <input type="hidden" name="sort" value="unanswered" />
            ) : null}
            <label htmlFor="v3-inbox-search" className="sr-only">
              Найти диалог
            </label>
            {/* Лупа в поле — и есть «Найти» (44 px, без отдельной рамки); Enter работает так же. */}
            <div className="relative">
              <button
                type="submit"
                aria-label="Найти"
                className="absolute inset-y-0 start-0 inline-flex w-11 items-center justify-center rounded-ctl text-fg-3 hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Icon name="search" size={18} className="shrink-0" />
              </button>
              <input
                id="v3-inbox-search"
                name="q"
                type="search"
                enterKeyHint="search"
                maxLength={200}
                defaultValue={view.searchQuery ?? ""}
                placeholder="Имя, телефон или тема"
                className="min-h-11 w-full min-w-0 rounded-ctl border border-control-edge bg-surface ps-11 pe-3 t-body text-fg placeholder:text-fg-3"
              />
            </div>
          </form>
          {/* Тот же выпадающий выбор, что «Сортировка» «Студентов»: ссылки в
              адресе, выбранный — с галочкой и aria-current. */}
          <div className="mt-2 flex" data-testid="v3-inbox-sort">
            <FilterMenu
              label="Сортировка"
              valueLabel={SORT_OPTIONS.find((option) => option.sort === view.sort)?.valueLabel ?? null}
              options={SORT_OPTIONS.map((option) => ({
                key: option.sort,
                label: option.label,
                href: view.sortHrefs[option.sort],
                selected: option.sort === view.sort,
              }))}
            />
          </div>
        </div>

        {view.queueNewestHref ? (
          <nav aria-label="К новым диалогам" className="flex min-h-12 items-center border-b border-border px-3 py-1">
            <Link
              href={view.queueNewestHref}
              className="inline-flex min-h-11 items-center rounded-ctl px-2 t-label text-fg-2 hover:bg-surface-2"
              data-testid="v3-inbox-queue-newest"
            >
              ← К новым
            </Link>
          </nav>
        ) : null}

        <ol className="min-h-0 flex-1 overflow-y-auto">
          {view.conversations.map((conversation) => {
            const active = conversation.id === open?.id;
            return (
              <li
                key={conversation.id}
                className="border-b border-border"
                data-testid="v3-inbox-row"
                data-conversation-id={conversation.id}
              >
                <Link
                  href={conversation.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-16 w-full flex-col justify-center gap-0.5 px-4 py-2.5 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring ${
                    active ? "bg-accent-weak" : "hover:bg-surface-2"
                  }`}
                >
                  <span className="flex w-full items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate t-item text-fg">
                      {conversation.person}
                    </span>
                    <span className="t-meta shrink-0 font-mono tabular-nums text-fg-3">
                      {conversation.updatedAt}
                    </span>
                  </span>
                  {conversation.phone ? (
                    <ContactPhone phone={conversation.phone} className="t-meta tabular-nums text-fg-2" />
                  ) : null}
                  {conversation.waitingSince ? (
                    <span className="t-caption text-warn" title={`Ждёт ответа с ${conversation.waitingSince}`}>
                      Ждёт ответа
                      {conversation.awaitingReplyFor
                        ? ` · ${conversation.awaitingReplyFor}`
                        : ` с ${conversation.waitingSince}`}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
          {view.queueOlderHref ? (
            <li className="flex min-h-12 items-center justify-end px-3 py-1">
              <Link
                href={view.queueOlderHref}
                rel="next"
                className="inline-flex min-h-11 items-center rounded-ctl px-2 t-label text-fg-2 hover:bg-surface-2"
                data-testid="v3-inbox-queue-older"
              >
                Ранее →
              </Link>
            </li>
          ) : null}
          {!hasConversations ? (
            <li className="px-4 py-10 sm:px-6" data-testid="v3-inbox-empty">
              <h2 className="t-section text-fg">{emptyTitle}</h2>
              <p className="mt-2 max-w-prose t-body-compact text-fg-2">
                {view.queueNewestHref
                  ? "Вернитесь к новым диалогам, чтобы обновить список."
                  : hasFilters
                    ? "Попробуйте другой запрос или сбросьте фильтры."
                    : "Здесь отображаются диалоги, к которым у вас есть доступ."}
              </p>
              {hasFilters && !view.queueNewestHref ? (
                <Link
                  href="/inbox"
                  className={`${QUEUE_SECONDARY} mt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring`}
                  data-testid="v3-inbox-clear-filters"
                >
                  Сбросить фильтры
                </Link>
              ) : null}
            </li>
          ) : null}
        </ol>
      </section>

      {open ? (
        <section
          aria-label={`Переписка: ${spokenTitle}`}
          className="v3-inbox-thread flex min-h-0 min-w-0 flex-col"
          data-testid="v3-inbox-thread"
          data-conversation-id={open.id}
        >
          <header className="flex shrink-0 items-start gap-2 border-b border-border px-3 py-2.5 @2xl:px-4">
            <Link
              href={view.queueCurrentHref}
              aria-label="Назад к списку диалогов"
              className="-ms-1 inline-flex size-11 shrink-0 items-center justify-center rounded-nav text-fg-2 hover:bg-surface-2 hover:text-fg @4xl:hidden"
            >
              <Icon name="arrow-left" size={20} />
            </Link>
            {/* Шапка выровнена по верху: первая строка имени стоит на одной линии с центром кнопок 44 px (`pt-2.5`),
                а не разъезжается по высоте, когда под именем чипы, номер и слова о канале. */}
            <div className="min-w-0 flex-1 pt-2.5">
              {/* Имя не сжимается первым: при нехватке ширины чипы
                  переносятся на свою строку, а имя остаётся целым. */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="t-section min-w-0 basis-full break-words text-fg @2xl:basis-auto">{open.person}</h2>
                {open.chat.stage ? (
                  <StageChip label={open.chat.stage.label} phase={open.chat.stage.phase} />
                ) : null}
                {open.chat.autoreplyAtNight ? (
                  <span className="contents" data-testid="v3-inbox-autoreply-chip">
                    <Pill tone="neutral">
                      <Icon name="moon" size={12} className="me-1 shrink-0" />
                      Ночью отвечает автоответчик
                    </Pill>
                  </span>
                ) : null}
                {open.waitingSince ? (
                  <Pill tone="warn">
                    Ждёт ответа{open.awaitingReplyFor ? ` · ${open.awaitingReplyFor}` : ""}
                  </Pill>
                ) : null}
              </div>
              {open.phone ? (
                <ContactPhone phone={open.phone} className="mt-0.5 block t-meta tabular-nums text-fg-2" />
              ) : null}
              {openWarning ? (
                <p className="mt-0.5 t-meta text-warn" role="status" data-testid="v3-inbox-thread-channel">
                  {openWarning}
                </p>
              ) : null}
            </div>
            {dial?.status === "ready" && open.canonicalContext.leadId ? (
              <DialButton leadId={open.canonicalContext.leadId} mapped={dial.mapped} subject={open.person} />
            ) : null}
            {profileHref ? (
              <Link
                href={profileHref}
                className="inline-flex min-h-11 shrink-0 items-center rounded-ctl px-2.5 t-label text-fg underline decoration-fg-3 underline-offset-2 hover:decoration-fg"
                data-testid="v3-inbox-profile-link"
              >
                {profileLabel}
              </Link>
            ) : null}
          </header>
          <InboxChat
            key={open.id}
            conversationId={open.id}
            person={spokenTitle}
            chat={open.chat}
            listPulse={view.listPulse}
            searchQuery={view.searchQuery}
            sort={view.sort}
            tab={view.tab}
            storageScope={storageScope}
            mediaAttachmentContext={mediaAttachmentContext}
            assistant={assistant}
          />
        </section>
      ) : hasConversations ? (
        <section className="hidden place-items-center bg-bg p-8 text-center @4xl:grid" data-testid="v3-inbox-next">
          {nextWaiting ? (
            <div className="flex flex-col items-center gap-3">
              <p className="max-w-[48ch] t-body text-fg-2">
                Ждёт ответа:{" "}
                {nextWaiting.phone && nextWaiting.person === "WhatsApp" ? (
                  <ContactPhone phone={nextWaiting.phone} className="font-semibold tabular-nums text-fg" />
                ) : (
                  <span className="font-semibold text-fg">{nextWaiting.person}</span>
                )}
                {nextWaiting.awaitingReplyFor ? ` · ${nextWaiting.awaitingReplyFor}` : ""}
              </p>
              <Link href={nextWaiting.href} className={`${QUEUE_SECONDARY} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring`}>
                Открыть
              </Link>
            </div>
          ) : wholeListRead ? (
            <p className="t-body text-fg-3">Все ответы даны</p>
          ) : (
            <p className="t-body text-fg-3">Выберите диалог слева</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
