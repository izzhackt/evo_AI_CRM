/**
 * B2B-партнёры (миграция «platform_b2b_partners»): постоянные коды, подписи (единственный словарь раздела) и разбор
 * ответов базы. Чистый модуль без серверных импортов.
 */

export const B2B_STAGES = ["found", "qualified", "contacted", "replied", "talks", "partner", "declined"] as const;
export type B2bStage = (typeof B2B_STAGES)[number];
export const B2B_STAGE_LABELS: Readonly<Record<B2bStage, string>> = {
  found: "Нашли",
  qualified: "Подходит",
  contacted: "Написали",
  replied: "Ответили",
  talks: "Переговоры",
  partner: "Партнёр",
  declined: "Не интересно",
};

export const B2B_KINDS = [
  "school", "learning_center", "language_school", "university", "agency", "platform", "marketing", "government", "employer", "other",
] as const;
export type B2bKind = (typeof B2B_KINDS)[number];
export const B2B_KIND_LABELS: Readonly<Record<B2bKind, string>> = {
  school: "Школа",
  learning_center: "Учебный центр",
  language_school: "Языковые курсы",
  university: "Вуз",
  agency: "Агентство",
  platform: "Платформа",
  marketing: "Маркетинг",
  government: "Госорган",
  employer: "Работодатель",
  other: "Другое",
};
/** Названия групп в фильтре списка. */
export const B2B_KIND_GROUP_LABELS: Readonly<Record<B2bKind, string>> = {
  school: "Школы",
  learning_center: "Учебные центры",
  language_school: "Языковые курсы",
  university: "Вузы",
  agency: "Агентства",
  platform: "Платформы",
  marketing: "Маркетинг",
  government: "Госорганы",
  employer: "Работодатели",
  other: "Другое",
};
/** Своя страна в строке списка не повторяется. */
export const B2B_HOME_COUNTRY = "Кыргызстан";

export const B2B_PRIORITIES = ["high", "normal", "low"] as const;
export type B2bPriority = (typeof B2B_PRIORITIES)[number];
export const B2B_PRIORITY_LABELS: Readonly<Record<B2bPriority, string>> = { high: "Высокая", normal: "Обычная", low: "Низкая" };

export const B2B_CONTACT_CHANNELS = ["email", "phone", "whatsapp", "instagram"] as const;
export type B2bContactChannel = (typeof B2B_CONTACT_CHANNELS)[number];
export const B2B_MESSAGE_CHANNELS = ["email", "whatsapp", "instagram"] as const;
export type B2bMessageChannel = (typeof B2B_MESSAGE_CHANNELS)[number];
export const B2B_CHANNEL_LABELS: Readonly<Record<B2bContactChannel | "note", string>> = {
  email: "Почта",
  phone: "Телефон",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  note: "Заметка",
};

export const B2B_MESSAGE_KINDS = ["offer", "reply", "reminder"] as const;
export type B2bMessageKind = (typeof B2B_MESSAGE_KINDS)[number];
export const B2B_KIND_OF_MESSAGE_LABELS: Readonly<Record<B2bMessageKind, string>> = {
  offer: "Предложение",
  reply: "Ответ",
  reminder: "Напоминание",
};

/** Почему письмо нельзя одобрить или отправить. Коды отдаёт база. */
export const B2B_REFUSAL_LABELS: Readonly<Record<string, string>> = {
  not_found: "Партнёра нет в базе.",
  do_not_contact: "Партнёр просил не писать: пометку снимает только человек.",
  stop_phrase: "В последнем сообщении просят не писать.",
  declined: "Партнёр отмечен «Не интересно».",
  no_address: "Нет почты партнёра.",
  chat_not_started: "В WhatsApp и Instagram отвечаем только тем, кто написал первым. Первое письмо — почтой.",
  reminder_email_only: "Напоминания — только почтой.",
  already_queued: "Уже есть одобренное письмо: сначала отправьте или отмените его.",
  offer_exists: "Предложение уже есть: второго не отправляем.",
  waiting_reply: "Ждём ответа партнёра.",
  nothing_to_answer: "Партнёр ещё не написал.",
  nothing_to_remind: "Напоминать не о чем: мы ещё не писали.",
  they_replied: "Партнёр уже ответил — нужен ответ, а не напоминание.",
  too_early: "Напоминание — не раньше чем через 4 дня.",
  reminders_done: "Два напоминания уже были.",
  access_closed: "Лид ушёл из «Сотрудничества» или человек уже клиент: черновик агента не отправляется.",
  daily_limit: "Лимит новых контактов на сегодня исчерпан: отправьте или отмените уже одобренные или подождите до завтра.",
  not_draft: "Письмо уже изменилось. Прочитайте его ещё раз.",
  not_approved: "Письмо уже изменилось. Прочитайте его ещё раз.",
};

/** Ответ действия экрана, когда команда не прошла. */
export const B2B_ERROR_LABELS: Readonly<Record<string, string>> = {
  forbidden: "Нет прав на это действие.",
  invalid: "Проверьте поля.",
  duplicate: "Такой партнёр или контакт уже есть.",
  missing: "Запись не найдена — обновите страницу.",
  no_chat: "Нет привязанного чата этого канала с входящим сообщением.",
  unavailable: "Не получилось. Повторите позже.",
};

export const B2B_LOG_LABELS: Readonly<Record<string, string>> = {
  "b2b.partner.save": "Карточка сохранена",
  "b2b.contact.add": "Добавлен контакт",
  "b2b.contact.remove": "Убран контакт",
  "b2b.draft.save": "Черновик",
  "b2b.draft.approve": "Одобрено",
  "b2b.draft.discard": "Черновик отменён",
  "b2b.message.sent": "Отправлено",
  "b2b.reply.log": "Записан ответ",
  "b2b.note.add": "Заметка",
  "b2b.stop.set": "Отмечено «Не писать»",
  "b2b.stop.clear": "Пометка «Не писать» снята",
  "b2b.chat.claim": "Чат отнесён к партнёру",
  "b2b.chat.link": "Чат привязан по номеру",
  "b2b.lead.add": "Добавлен из воронки «Сотрудничество»",
  "b2b.lead.link": "Связан с лидом воронки",
  "b2b.lead.stop": "Просил не писать в чате лида",
  "b2b.lead.remove": "Удалён вместе с уходом лида из «Сотрудничества»",
  "b2b.agent.partner.add": "Нашёл организацию",
  "b2b.agent.partner.save": "Карточка обновлена",
  "b2b.agent.contact.add": "Добавил контакт",
  "b2b.agent.draft.save": "Подготовил черновик",
  "b2b.agent.note.add": "Заметка",
  "b2b.agent.stop.set": "Отметил «Не писать»",
  "b2b.reply.not.needed": "Ответ не нужен",
  "b2b.import": "Переписка загружена из почты",
};

export type B2bBoardFlags = Readonly<Pick<B2bBoardPartner, "kind" | "stage" | "doNotContact" | "pending" | "awaitingUs" | "reminderDue">>;

export type B2bBoardPartner = Readonly<{
  id: string;
  name: string;
  kind: B2bKind;
  city: string | null;
  country: string | null;
  /** Адреса, номера и ники — только для поиска по списку. */
  addresses: readonly string[];
  stage: B2bStage;
  priority: B2bPriority;
  doNotContact: boolean;
  pending: "draft" | "approved" | null;
  awaitingUs: boolean;
  reminderDue: boolean;
  /** Последнее письмо или сообщение (не заметка): когда, чьё и начало текста. */
  lastAt: string | null;
  lastFromUs: boolean;
  lastText: string | null;
}>;

export type B2bBoard = Readonly<{ newToday: number; newLimit: number; partners: readonly B2bBoardPartner[] }>;

export type B2bContact = Readonly<{
  id: string;
  channel: B2bContactChannel;
  value: string;
  personName: string | null;
  roleTitle: string | null;
  sourceUrl: string | null;
  /** Контакт взят у лида, который уже не в «Сотрудничестве»: письмо на него не адресуется. */
  closed: boolean;
}>;

export type B2bFeedItem = Readonly<{
  id: string;
  at: string;
  channel: B2bContactChannel | "note";
  direction: "in" | "out" | "internal";
  kind: B2bMessageKind | "note" | null;
  subject: string | null;
  body: string;
  author: "staff" | "agent" | "partner";
  /** Сообщение из чата Inbox; null — запись самой ленты партнёра. */
  conversationId: string | null;
  /** Номер или ник этого чата. */
  chatLabel: string | null;
  /** Отправитель, получатели и имена вложений письма из почты. */
  sender: string | null;
  recipients: string | null;
  attachments: readonly string[];
}>;

export type B2bPending = Readonly<{
  id: string;
  channel: B2bMessageChannel;
  kind: B2bMessageKind;
  status: "draft" | "approved";
  subject: string | null;
  body: string;
  author: "staff" | "agent";
  refusal: string | null;
}>;

export type B2bChat = Readonly<{
  conversationId: string;
  channel: "whatsapp" | "instagram";
  /** Номер или ник: видно, куда уйдёт ответ. */
  label: string | null;
  linked: boolean;
  /** У чата есть открытый лид продаж: его стадия. */
  leadStage: string | null;
  /** Привязан, но сейчас закрыт (стал клиентским или лид ушёл из «Сотрудничества»): его сообщений в ленте партнёра нет. */
  excluded: boolean;
  /** Закрыт именно потому, что лид ушёл из «Сотрудничества» или закрыт. */
  leftPartnership: boolean;
  lastInboundMessageId: string | null;
}>;

export type B2bLogEntry = Readonly<{ action: string; at: string; actorName: string | null }>;

export type B2bPartner = Readonly<{
  id: string;
  name: string;
  kind: B2bKind;
  city: string | null;
  country: string | null;
  website: string | null;
  summary: string | null;
  source: "manual" | "agent_search" | "inbound_chat" | "website";
  sourceUrl: string | null;
  stage: B2bStage;
  priority: B2bPriority;
  doNotContact: boolean;
  doNotContactReason: "asked" | "manual" | null;
  nextReminderOn: string | null;
  ownerName: string | null;
}>;

export type B2bCard = Readonly<{
  partner: B2bPartner;
  contacts: readonly B2bContact[];
  /** Последние сообщения; всего их `feedTotal`. */
  feed: readonly B2bFeedItem[];
  feedTotal: number;
  /** Когда пришло входящее, которое ждёт ответа; null — ждать нечего или отмечено «Ответ не нужен». */
  awaitingSince: string | null;
  pending: B2bPending | null;
  chats: readonly B2bChat[];
  log: readonly B2bLogEntry[];
}>;

/** Что человек должен сделать с партнёром прямо сейчас; порядок — очерёдность в списке «Ждут вас». */
export const B2B_TODOS = ["send", "approve", "reply", "remind"] as const;
export type B2bTodo = (typeof B2B_TODOS)[number];
export const B2B_TODO_LABELS: Readonly<Record<B2bTodo, string>> = {
  send: "Отправить",
  // Человеку это один шаг: нажатие «Открыть в почте» или «Отправить» в чат само одобряет черновик.
  approve: "Отправить",
  reply: "Ответить",
  remind: "Напомнить",
};

export function b2bTodo(partner: Pick<B2bBoardFlags, "doNotContact" | "pending" | "awaitingUs" | "reminderDue">): B2bTodo | null {
  if (partner.doNotContact) return null;
  if (partner.pending === "approved") return "send";
  if (partner.pending === "draft") return "approve";
  if (partner.awaitingUs) return "reply";
  return partner.reminderDue ? "remind" : null;
}

export type B2bGroup = Readonly<{ key: "todo" | B2bStage; label: string; partners: readonly B2bBoardPartner[] }>;

/** Список экрана: сначала «Ждут вас» по очерёдности, затем остальные по этапам. Каждый партнёр — один раз, пустых групп нет. */
export function b2bGroups(partners: readonly B2bBoardPartner[]): readonly B2bGroup[] {
  const todo = B2B_TODOS.flatMap((step) => partners.filter((partner) => b2bTodo(partner) === step));
  const rest = partners.filter((partner) => b2bTodo(partner) === null);
  return [
    { key: "todo" as const, label: "Ждут вас", partners: todo },
    ...B2B_STAGES.map((stage) => ({ key: stage, label: B2B_STAGE_LABELS[stage], partners: rest.filter((partner) => partner.stage === stage) })),
  ].filter((group) => group.partners.length > 0);
}

/** Фильтр списка по виду из адреса (`?kind=`); всё прочее — все партнёры. */
export function parseB2bKind(value: unknown): B2bKind | null {
  return member(value, B2B_KINDS);
}

export function b2bOfKind(partners: readonly B2bBoardPartner[], kind: B2bKind | null): readonly B2bBoardPartner[] {
  return kind ? partners.filter((partner) => partner.kind === kind) : partners;
}

/** Поиск по названию, городу, стране и адресу контакта. Номер записан как угодно, поэтому набранный сверяется и по цифрам. */
export function b2bSearch(partners: readonly B2bBoardPartner[], query: string): readonly B2bBoardPartner[] {
  const words = query.trim().toLocaleLowerCase("ru");
  if (words === "") return partners;
  const digits = /^[\d\s()+.\p{Dash}]+$/u.test(words) ? words.replace(/\D/gu, "") : "";
  // «0555…» — местная запись: в сохранённом «+996 555…» этого нуля нет.
  const numbers = digits.length < 5 ? [] : [digits, ...(digits.startsWith("0") ? [digits.slice(1)] : [])];
  const byNumber = (value: string) => !value.includes("@") && numbers.some((number) => value.replace(/\D/gu, "").includes(number));
  return partners.filter((partner) =>
    [partner.name, partner.city, partner.country, ...partner.addresses].join("\n").toLocaleLowerCase("ru").includes(words)
    || partner.addresses.some(byNumber));
}

/** Сколько последних сообщений открывается сразу, сколько добавляет «Показать раньше» и сколько отдаёт база. */
export const B2B_FEED_PAGE = 30;
export const B2B_FEED_STEP = 100;
const B2B_FEED_MAX = 5000;

export function parseB2bLetters(value: unknown): number {
  const asked = typeof value === "string" && /^\d{1,4}$/u.test(value) ? Number(value) : B2B_FEED_PAGE;
  return Math.min(Math.max(asked, B2B_FEED_PAGE), B2B_FEED_MAX);
}

/** Как открыт выбранный партнёр: карточка вместо переписки и сколько писем показано. */
export type B2bView = Readonly<{ about?: boolean; letters?: number }>;

/** Адрес экрана: открытый партнёр, фильтр, карточка и сколько писем показано. */
export function b2bHref(at: B2bView & Readonly<{ partner?: string | null; kind?: B2bKind | null }>): string {
  const query = new URLSearchParams();
  if (at.partner) query.set("partner", at.partner);
  if (at.kind) query.set("kind", at.kind);
  if (at.about) query.set("view", "about");
  if (at.letters && at.letters > B2B_FEED_PAGE) query.set("letters", String(at.letters));
  const search = query.toString();
  return search ? `/partners?${search}` : "/partners";
}

/** Кого открыть, если в адресе никого нет: первую строку списка. */
export function b2bFirstPartnerId(partners: readonly B2bBoardPartner[]): string | null {
  return b2bGroups(partners)[0]?.partners[0]?.id ?? null;
}

/** «Re: Re: Встреча» и «встреча» — одна тема. */
function subjectRoot(subject: string): string {
  return subject.replace(/^(?:\s*re\s*:)+/iu, "").trim().toLocaleLowerCase("ru");
}

/** Тема переписки: тема последнего письма, у которого она есть. */
export function b2bThreadSubject(feed: readonly B2bFeedItem[]): string | null {
  return [...feed].reverse().find((item) => item.subject)?.subject ?? null;
}

/** Тему ответа «Re: …» не повторяем, если выше в переписке уже стоит она же. */
export function b2bRepeatsSubject(subject: string, above: string | null): boolean {
  return above !== null && /^\s*re\s*:/iu.test(subject) && subjectRoot(subject) === subjectRoot(above);
}

/** Что писать сейчас: ответ, если последнее слово за партнёром; напоминание, если мы уже писали; иначе предложение. */
export function b2bNextMessageKind(feed: readonly B2bFeedItem[]): B2bMessageKind {
  const last = [...feed].reverse().find((item) => item.direction !== "internal");
  return !last ? "offer" : last.direction === "in" ? "reply" : "reminder";
}

type Row = Record<string, unknown>;
function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parseB2bId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}
function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}
function member<T extends string>(value: unknown, list: readonly T[]): T | null {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null;
}
function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).filter((item): item is string => typeof item === "string" && item.length > 0);
}
function rows<T>(value: unknown, parse: (row: Row) => T | null): T[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const parsed = isRow(item) ? parse(item) : null;
    return parsed === null ? [] : [parsed];
  });
}

/** То, по чему считаются виды, этапы и «Ждут вас»: этого достаточно отчёту Директора, имя и адреса ему не нужны. */
export function parseB2bBoardFlags(value: unknown): B2bBoardFlags | null {
  if (!isRow(value)) return null;
  const kind = member(value.kind, B2B_KINDS);
  const stage = member(value.stage, B2B_STAGES);
  if (!kind || !stage) return null;
  return {
    kind, stage, doNotContact: value.doNotContact === true, pending: member(value.pending, ["draft", "approved"] as const),
    awaitingUs: value.awaitingUs === true, reminderDue: value.reminderDue === true,
  };
}

function parseBoardPartner(row: Row): B2bBoardPartner | null {
  const id = parseB2bId(row.id);
  const name = text(row.name);
  const flags = parseB2bBoardFlags(row);
  if (!id || !name || !flags) return null;
  return {
    ...flags, id, name, city: text(row.city), country: text(row.country), addresses: strings(row.addresses),
    priority: member(row.priority, B2B_PRIORITIES) ?? "normal",
    lastAt: text(row.lastAt), lastFromUs: row.lastFromUs === true, lastText: text(row.lastText),
  };
}

export function parseB2bBoard(value: unknown): B2bBoard | null {
  if (!isRow(value) || !Array.isArray(value.partners)) return null;
  return { newToday: count(value.newToday), newLimit: count(value.newLimit), partners: rows(value.partners, parseBoardPartner) };
}

/** Карточка партнёра в колонке «Сотрудничество» воронки продаж: без текстов писем и контактов (`platform.b2b_funnel_v1`). */
export type B2bFunnelPartner = Readonly<{
  id: string;
  name: string;
  kind: B2bKind;
  country: string | null;
  /** Есть в чтении, намеренно не рисуется. */
  stage: B2bStage;
  /** Партнёр написал последним, ему можно писать и это ещё не отвечено. */
  waiting: boolean;
  lastAt: string | null;
  /** Лиды этого партнёра, стоящие сейчас на этапе «Сотрудничество». */
  leadIds: readonly string[];
}>;

export function parseB2bFunnel(value: unknown): readonly B2bFunnelPartner[] | null {
  if (!isRow(value) || !Array.isArray(value.partners)) return null;
  return rows(value.partners, (row) => {
    const id = parseB2bId(row.id);
    const name = text(row.name);
    const kind = member(row.kind, B2B_KINDS);
    const stage = member(row.stage, B2B_STAGES);
    return id && name && kind && stage
      ? { id, name, kind, stage, country: text(row.country), waiting: row.waiting === true, lastAt: text(row.lastAt),
          leadIds: (Array.isArray(row.leadIds) ? row.leadIds : []).map(parseB2bId).filter((lead): lead is string => lead !== null) }
      : null;
  });
}

/** Что колонка «Сотрудничество» показывает из партнёров: карточки, «не загрузились» или ничего (`null`). */
export type B2bFunnelColumn = readonly B2bFunnelPartner[] | "failed" | null;

/**
 * Партнёры на доске под этими фильтрами. `read` — ответ базы или `null`, если партнёры смотрящему не открыты. Ответственный и срок
 * отбирают лидов — партнёров тогда нет. Поиск — по названию и стране. Сначала ждущие ответа, дальше по дате последнего письма, без
 * писем — в конце (внутри — по названию, как пришли).
 */
export function b2bFunnelColumn(
  read: Readonly<{ status: "ready"; value: readonly B2bFunnelPartner[] }> | Readonly<{ status: "denied" | "missing" | "unavailable" }> | null,
  filters: Readonly<{ q: string | null; due: string; assignment: string; owner: string | null }>,
): B2bFunnelColumn {
  if (!read || read.status === "denied") return null;
  if (filters.due !== "all" || filters.assignment !== "all" || filters.owner !== null) return null;
  if (read.status !== "ready") return "failed";
  const words = (filters.q ?? "").trim().toLocaleLowerCase("ru");
  const at = (partner: B2bFunnelPartner) => (partner.lastAt ? Date.parse(partner.lastAt) : 0);
  return read.value
    .filter((partner) => words === "" || `${partner.name}\n${partner.country ?? ""}`.toLocaleLowerCase("ru").includes(words))
    .sort((a, b) => Number(b.waiting) - Number(a.waiting) || at(b) - at(a));
}

/** Лид — уже партнёр: какой и ждёт ли тот ответа. Ключ — id лида. */
export type B2bLeadPartners = Readonly<Record<string, Readonly<{ partnerId: string; waiting: boolean }>>>;

/** Лиды партнёров из чтения воронки: не зависит от поиска и фильтров доски — ссылка на партнёра принадлежит карточке лида. */
export function b2bLeadPartners(
  read: Readonly<{ status: "ready"; value: readonly B2bFunnelPartner[] }> | Readonly<{ status: "denied" | "missing" | "unavailable" }> | null,
): B2bLeadPartners {
  if (read?.status !== "ready") return {};
  return Object.fromEntries(read.value.flatMap((partner) =>
    partner.leadIds.map((lead) => [lead, { partnerId: partner.id, waiting: partner.waiting }] as const)));
}

/**
 * «Сотрудничество»: лид и его партнёр — одна карточка, карточка лида. Партнёр, чей лид стоит в колонке, отдельно не рисуется; лиды,
 * чей партнёр ждёт ответа, — первыми в своей колонке (как ждущие партнёры).
 */
export function b2bCooperation<Lead extends Readonly<{ id: string; stageKey: string }>>(
  column: B2bFunnelColumn, links: B2bLeadPartners, leads: readonly Lead[],
): Readonly<{ column: B2bFunnelColumn; leads: readonly Lead[] }> {
  const shown = new Set(leads.filter((lead) => lead.stageKey === "partnership").map((lead) => lead.id));
  const waits = (lead: Lead) => lead.stageKey === "partnership" && links[lead.id]?.waiting === true;
  return {
    column: column === null || column === "failed" ? column : column.filter((partner) => !partner.leadIds.some((lead) => shown.has(lead))),
    leads: [...leads].sort((a, b) => Number(waits(b)) - Number(waits(a))),
  };
}

function parseContact(row: Row): B2bContact | null {
  const id = parseB2bId(row.id);
  const channel = member(row.channel, B2B_CONTACT_CHANNELS);
  const value = text(row.value);
  return id && channel && value
    ? { id, channel, value, personName: text(row.personName), roleTitle: text(row.roleTitle), sourceUrl: text(row.sourceUrl),
      closed: row.closed === true }
    : null;
}

function parseFeedItem(row: Row): B2bFeedItem | null {
  const id = parseB2bId(row.id);
  const at = text(row.at);
  const channel = member(row.channel, [...B2B_CONTACT_CHANNELS, "note"] as const);
  const direction = member(row.direction, ["in", "out", "internal"] as const);
  const body = typeof row.body === "string" ? row.body : null;
  if (!id || !at || !channel || !direction || body === null) return null;
  return {
    id, at, channel, direction, body, subject: text(row.subject),
    kind: member(row.kind, [...B2B_MESSAGE_KINDS, "note"] as const),
    author: member(row.author, ["staff", "agent", "partner"] as const) ?? (direction === "in" ? "partner" : "staff"),
    conversationId: parseB2bId(row.conversationId), chatLabel: text(row.chatLabel),
    sender: text(row.sender), recipients: text(row.recipients), attachments: strings(row.attachments),
  };
}

function parsePending(value: unknown): B2bPending | null {
  if (!isRow(value)) return null;
  const id = parseB2bId(value.id);
  const channel = member(value.channel, B2B_MESSAGE_CHANNELS);
  const kind = member(value.kind, B2B_MESSAGE_KINDS);
  const status = member(value.status, ["draft", "approved"] as const);
  const body = text(value.body);
  return id && channel && kind && status && body
    ? { id, channel, kind, status, body, subject: text(value.subject), author: member(value.author, ["staff", "agent"] as const) ?? "staff", refusal: text(value.refusal) }
    : null;
}

function parseChat(row: Row): B2bChat | null {
  const conversationId = parseB2bId(row.conversationId);
  const channel = member(row.channel, ["whatsapp", "instagram"] as const);
  return conversationId && channel
    ? { conversationId, channel, label: text(row.label), linked: row.linked === true, leadStage: text(row.leadStage),
        excluded: row.excluded === true, leftPartnership: row.leftPartnership === true,
        lastInboundMessageId: parseB2bId(row.lastInboundMessageId) }
    : null;
}

export function parseB2bCard(value: unknown): B2bCard | null {
  if (!isRow(value) || !isRow(value.partner)) return null;
  const p = value.partner;
  const id = parseB2bId(p.id);
  const name = text(p.name);
  const kind = member(p.kind, B2B_KINDS);
  const stage = member(p.stage, B2B_STAGES);
  if (!id || !name || !kind || !stage) return null;
  const feed = rows(value.feed, parseFeedItem);
  return {
    partner: {
      id, name, kind, stage, city: text(p.city), country: text(p.country), website: text(p.website), summary: text(p.summary),
      source: member(p.source, ["manual", "agent_search", "inbound_chat", "website"] as const) ?? "manual",
      sourceUrl: text(p.sourceUrl), priority: member(p.priority, B2B_PRIORITIES) ?? "normal",
      doNotContact: p.doNotContact === true, doNotContactReason: member(p.doNotContactReason, ["asked", "manual"] as const),
      nextReminderOn: text(p.nextReminderOn), ownerName: text(p.ownerName),
    },
    contacts: rows(value.contacts, parseContact),
    feed,
    feedTotal: Math.max(count(value.feedTotal), feed.length),
    awaitingSince: text(value.awaitingSince),
    pending: parsePending(value.pending),
    chats: rows(value.chats, parseChat),
    log: rows(value.log, (row) => text(row.action) && text(row.at)
      ? { action: String(row.action), at: String(row.at), actorName: text(row.actorName) } : null),
  };
}

export const B2B_OPERATIONS = [
  "partner.save", "contact.add", "contact.remove", "draft.save", "draft.approve", "draft.discard", "message.sent", "reply.log", "note.add",
  "stop.set", "stop.clear", "chat.claim", "reply.not_needed",
] as const;
export type B2bOperation = (typeof B2B_OPERATIONS)[number];

export type B2bCommandResult = Readonly<{
  status: "created" | "saved" | "duplicate" | "approved" | "refused" | "discarded" | "sent" | "stopped" | "cleared" | "linked" | "removed";
  partnerId: string | null;
  messageId: string | null;
  /** Почему нельзя: у черновика — подсказка заранее, у одобрения — сам отказ. */
  refusal: string | null;
  stopped: boolean;
  leadClosed: boolean;
  /** Лид уже в работе и оставлен намеренно. */
  leadKept: boolean;
  /** Новый лид, который этому человеку закрыть нельзя (чужой, вне его охвата) или не вышло: он остаётся. */
  leadNotClosed: boolean;
}>;

export function parseB2bCommandResult(value: unknown): B2bCommandResult | null {
  if (!isRow(value)) return null;
  const status = member(value.status, [
    "created", "saved", "duplicate", "approved", "refused", "discarded", "sent", "stopped", "cleared", "linked", "removed",
  ] as const);
  if (!status) return null;
  return {
    status, partnerId: parseB2bId(value.partnerId), messageId: parseB2bId(value.messageId),
    refusal: text(value.refusal) ?? text(value.reason), stopped: value.stopped === true,
    leadClosed: value.leadClosed === true, leadKept: value.leadKept === true, leadNotClosed: value.leadNotClosed === true,
  };
}

/** Адрес кодируется целиком: «?bcc=…» из сохранённого контакта не станет вторым получателем. */
export function b2bMailtoAddress(address: string): string {
  return `mailto:${encodeURIComponent(address).replace("%40", "@")}`;
}

/** Письмо в своей почте: адрес, тема и текст уже подставлены (своего почтового ящика у раздела пока нет). */
export function b2bMailto(address: string, subject: string | null, body: string): string {
  const query = [subject ? `subject=${encodeURIComponent(subject)}` : null, `body=${encodeURIComponent(body)}`].filter(Boolean).join("&");
  return `${b2bMailtoAddress(address)}?${query}`;
}

/** Ссылку с сайта организации или источника открываем только по http(s). */
export function b2bSafeUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
