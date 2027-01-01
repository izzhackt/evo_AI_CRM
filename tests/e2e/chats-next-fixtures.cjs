"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Синтетические данные для «Нового вида» чатов («WhatsApp» `/inbox` и «Переписка» `/messages`):
 * tests/e2e/chats-next-static-render.cjs и tests/ui-next-chats.test.mjs. Люди, номера, дела и сообщения ВЫДУМАНЫ для
 * проверки вёрстки и не являются записями EVO; настоящих номеров, ключей и сессий здесь нет.
 */
const { staffRoleKeys } = require("./staff-role-templates.cjs");

const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const STUDENT = "aaaaaaaa-1111-4111-8111-000000000099";
const BASE_ACTOR = {
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: ME, organizationId: ORG, platformAccessVersion: 1, email: "synthetic@example.invalid", assignments: [], permissionKeys: [],
};
const ACTORS = {
  admin: { ...BASE_ACTOR, displayName: "Администратор (синтетический)", systemRole: "admin", presentationRole: null },
  preview: { ...BASE_ACTOR, displayName: "Администратор (синтетический)", systemRole: "admin", presentationRole: "sales" },
  sales: {
    ...BASE_ACTOR, displayName: "Менеджер продаж (синтетический)", systemRole: "staff", presentationRole: null,
    assignments: [{ label: "Sales Manager", scope: { kind: "own", key: null, resourceKind: null } }], permissionKeys: staffRoleKeys("sales-manager"),
  },
};

// --- «Переписка» (кабинет студента): «сейчас» — воскресенье 27.09.2026, 12:00 по Бишкеку ---------------------------
const READ_AT = "2026-09-27T06:00:00.000Z";
const caseId = (n) => `dddddddd-2222-4222-8222-${String(n).padStart(12, "0")}`;
const row = (n, name, fields) => ({
  studentCaseId: caseId(n), studentDisplayName: name, lastMessageSnippet: fields.snippet ?? null,
  lastMessageAt: fields.at ?? null, lastMessageAuthorMembershipId: fields.mine ? ME : fields.at ? STUDENT : null,
  awaitState: fields.state ?? "none", unread: fields.unread ?? false,
});
const ALL_ROWS = [
  row(3, "Данияр Макетов", { state: "needs_reply", at: "2026-09-27T05:20:00.000Z", snippet: "Прислал фото аттестата, так подойдёт?", unread: true }),
  row(4, "Лейла Тестовая", { state: "needs_reply", at: "2026-09-26T13:30:00.000Z", snippet: "Когда будет готов перевод диплома?", unread: true }),
  row(5, "Алина Условная", { state: "awaiting_student", at: "2026-09-26T10:00:00.000Z", snippet: "Пришлите, пожалуйста, скан паспорта.", mine: true }),
  row(1, "Нурай Образцова", { state: "needs_reply", at: "2026-09-25T08:00:00.000Z", snippet: "Добрый день! Какие документы нужны для визы?" }),
  row(6, "Софья Эскизова", { state: "awaiting_student", at: "2026-09-24T09:00:00.000Z", snippet: "Ждём от вас подписанное заявление.", mine: true }),
  row(7, "Руслан Черновиков", { at: "2026-09-20T07:00:00.000Z", snippet: "Спасибо, всё получил." }),
  row(9, "Нурсултан Бекмурзаевич Джумабаев-Осмоналиев", { at: "2026-09-19T07:00:00.000Z", snippet: "Длинное имя проверяет обрезку строки списка и шапки переписки." }),
  row(8, "Камила Вымыслова", {}),
];
const ANSWERED_ROWS = ALL_ROWS.map((item) => item.awaitState === "needs_reply"
  ? { ...item, awaitState: "awaiting_student", lastMessageAuthorMembershipId: ME, lastMessageSnippet: "Ответили, ждём документы.", unread: false }
  : item);

function threadPage() {
  const lines = [
    [false, "2026-09-24T04:10:00.000Z", "Здравствуйте! Хочу поступать в Китай на бакалавриат, с чего начать?"],
    [true, "2026-09-24T04:40:00.000Z", "Здравствуйте! Начнём с документов: паспорт, аттестат и его перевод. Список уже на портале."],
    [false, "2026-09-24T09:15:00.000Z", "Паспорт загрузила, аттестат отправлю завтра."],
    [true, "2026-09-24T10:02:00.000Z", "Отлично, паспорт видим. Проверим его сегодня."],
    [false, "2026-09-25T08:00:00.000Z", "Добрый день! Какие документы нужны для визы?"],
  ];
  const messages = lines.map(([mine, at, body], index) => ({
    id: `cccccccc-9999-4999-8999-${String(index + 1).padStart(12, "0")}`, sequenceId: String(index + 1),
    authorMembershipId: mine ? ME : STUDENT, authorName: mine ? "Администратор (синтетический)" : "Нурай Образцова",
    body, createdAt: at, quotedMessageId: null, quotedPreview: null, attachmentKind: null, attachmentId: null, attachmentLabel: null,
  })).reverse();
  return { messages, cursor: "1", hasMore: false, thread: { awaitState: "needs_reply", lastMessageAt: messages[0].createdAt, lastMessageSequenceId: "5" }, readSequenceId: "5" };
}
/** Лента со вложениями и днями «вчера» и «сегодня» (READ_AT — воскресенье 27.09, 12:00): проверяет тихий вид сообщений. */
const SLOT_ID = "99999999-3333-4333-8333-000000000001";
const TASK_ID = "99999999-3333-4333-8333-000000000002";
function quietThreadPage() {
  const lines = [
    [false, "2026-09-25T08:00:00.000Z", "Добрый день! Какие документы нужны для визы?", null],
    [true, "2026-09-26T05:00:00.000Z", "Посмотрите, пожалуйста, ваш паспорт на портале.", { attachmentKind: "document", attachmentId: SLOT_ID, attachmentLabel: "Паспорт" }],
    [true, "2026-09-26T05:05:00.000Z", "", { attachmentKind: "case_task", attachmentId: TASK_ID, attachmentLabel: "Подготовить перевод аттестата" }],
    [false, "2026-09-27T04:30:00.000Z", "Хорошо, всё увидела.", null],
  ];
  const messages = lines.map(([mine, at, body, attachment], index) => ({
    id: `cccccccc-9999-4999-8999-${String(index + 31).padStart(12, "0")}`, sequenceId: String(index + 1),
    authorMembershipId: mine ? ME : STUDENT, authorName: mine ? "Администратор (синтетический)" : "Нурай Образцова",
    body, createdAt: at, quotedMessageId: null, quotedPreview: null, attachmentKind: null, attachmentId: null, attachmentLabel: null, ...(attachment ?? {}),
  })).reverse();
  return { messages, cursor: "1", hasMore: false, thread: { awaitState: "needs_reply", lastMessageAt: messages[0].createdAt, lastMessageSequenceId: "4" }, readSequenceId: "4" };
}
const QUEUE_ROW = {
  studentCaseId: caseId(1), studentDisplayName: "Нурай Образцова", state: "active", admissionsDirection: "CN", targetCountry: null, targetDegree: "Бакалавриат",
  pipelineStage: "documents", pipelineHidden: false, nextAction: null, nextActionDueOn: null, dueBand: "no_step", admissionsVersion: "3",
  currentCuratorMembershipId: ME, currentCuratorDisplayName: "Администратор (синтетический)", isMine: true, attentionFlags: [], needsReply: true,
  overdueTaskCount: 0, documents: null, updatedAt: "2026-09-26T05:00:00.000000Z", cursor: "x",
};
const MESSAGE_HITS = [
  { studentCaseId: caseId(3), studentDisplayName: "Данияр Макетов", messageId: "cccccccc-9999-4999-8999-000000000101", messageAt: "2026-09-27T05:20:00.000Z", snippet: "Прислал фото аттестата, так подойдёт?" },
  { studentCaseId: caseId(1), studentDisplayName: "Нурай Образцова", messageId: "cccccccc-9999-4999-8999-000000000102", messageAt: "2026-09-24T09:15:00.000Z", snippet: "…Паспорт загрузила, аттестат отправлю завтра, а перевод позже." },
];
const MESSAGES_SCENARIOS = {
  cabinet: { search: {}, rows: ALL_ROWS },
  thread: { search: { case: caseId(1) }, rows: ALL_ROWS },
  "thread-long-name": { search: { case: caseId(9) }, rows: ALL_ROWS },
  "thread-quiet": { search: { case: caseId(1) }, rows: ALL_ROWS, threadPage: quietThreadPage },
  // Дело без куратора («pending»): документы ждут куратора, вложение-документ не открывается.
  "thread-await-curator": { search: { case: caseId(20) }, rows: ALL_ROWS, threadPage: quietThreadPage, caseState: "pending" },
  all: { search: { queue: "all" }, rows: ALL_ROWS },
  answered: { search: {}, rows: ANSWERED_ROWS },
  "answered-awaiting": { search: { queue: "awaiting_student" }, rows: ANSWERED_ROWS },
  // Поиск по тексту (443): по имени никто не найден, два дела найдены по сообщению («Найдено в сообщениях»).
  "list-message-hits": { search: { q: "аттестат", queue: "all" }, rows: ALL_ROWS, hits: MESSAGE_HITS },
  failure: { search: {}, rows: ALL_ROWS, failure: "unavailable" },
  forbidden: { search: {}, rows: ALL_ROWS, failure: "forbidden" },
};

// --- «WhatsApp»: «сейчас» — 06.10.2026, 14:00 по Бишкеку ----------------------------------------------------------
const WA_READ_AT = "2026-10-06T08:00:00.000Z";
const waId = (n) => `ffffffff-6666-4666-8666-${String(n).padStart(12, "0")}`;
const WA_CONVERSATION = waId(1);
// Срок ожидания считается в браузере из ISO-времени: в фикстурах оно «сейчас минус N», чтобы подпись («20 мин», «4 ч»)
// не зависела от дня прогона.
const FIXTURE_NOW = Date.now();
const agoIso = (text) => {
  const m = /^(\d+) (мин|ч|дн)$/u.exec(text ?? "");
  if (!m) return null;
  const unit = { "мин": 60_000, "ч": 3_600_000, "дн": 86_400_000 }[m[2]];
  return new Date(FIXTURE_NOW - Number(m[1]) * unit - 30_000).toISOString();
};
const waRow = (n, person, phone, updatedAt, listTime, lastMessage, waitingSince = null, awaitingReplyFor = null) => ({
  id: waId(n), person, phone, queue: "sales", status: "open", updatedAt, listTime, lastMessage, waitingSince,
  waitingSinceIso: waitingSince ? agoIso(awaitingReplyFor) : null, awaitingReplyFor, href: `/inbox?conversation=${waId(n)}`,
});
const last = (mine, text, media = null) => ({ mine, text, media });
// Фото собеседников (просьба владельца 27.12.2026) — нарисованные и ВЫДУМАННЫЕ, настоящих людей нет; `data:`, чтобы стенд не ходил в сеть.
const photo = (background, hair, skin, shirt) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" fill="${background}"/><circle cx="40" cy="32" r="18" fill="${hair}"/><circle cx="40" cy="37" r="13" fill="${skin}"/><path d="M10 80c3-19 15-27 30-27s27 8 30 27z" fill="${shirt}"/></svg>`)}`;
const PHOTOS = [photo("#e8b98c", "#3b2a20", "#f0c3a0", "#35507a"), photo("#9fc0d8", "#1f1a17", "#dca67f", "#2f6b52"), photo("#d8c7ee", "#5a3a22", "#eec1a2", "#8a3b5c"), photo("#2f4858", "#8b8178", "#d9a983", "#e0b646")];
/** Адрес, по которому картинки нет: вместо неё остаётся значок человека. */
const BROKEN_PHOTO = `/api/v3/inbox/conversations/${waId(5)}/avatar?v=0000000000000000`;
const WA_ROWS = [
  { ...waRow(1, "Аружан Примерова", "+996 ••• 31 07 15", "06.10 13:40", "13:40", last(false, "Спасибо! Жду."), "06.10 13:40", "20 мин"), avatarUrl: PHOTOS[0] },
  // Без имени: в строке вместо «WhatsApp» стоит номер; клиент прислал голосовое без текста.
  waRow(2, "WhatsApp", "+996 ••• 55 48 21", "06.10 12:05", "12:05", last(false, null, "audio")),
  { ...waRow(3, "Тимур Макетов", "+7 ••• 90 12 34", "06.10 09:12", "09:12", last(true, "Отправил подборку из трёх вузов с ценами.")), avatarUrl: PHOTOS[1] },
  { ...waRow(4, "Мадина Условная", "Instagram @madina.example", "05.10 18:30", "Вчера", last(false, "Хорошо, посмотрю документы вечером и вернусь с вопросами.")), channel: "instagram", avatarUrl: PHOTOS[2] },
  { ...waRow(5, "WhatsApp", "+996 ••• 90 48 21", "05.10 11:02", "Вчера", last(true, null, "image")), avatarUrl: BROKEN_PHOTO },
  { ...waRow(6, "Нурсултан Бекмурзаевич Джумабаев-Осмоналиев", "+996 ••• 12 46 64", "04.10 16:45", "04.10", last(false, "Здравствуйте, подскажите пожалуйста, какие документы нужны для поступления в университет Малайзии и сколько стоит оформление визы для студента")), avatarUrl: PHOTOS[3] },
  waRow(7, "Жанна Вымыслова", null, "03.10 10:20", "03.10", null),
];
const waMessage = (n, inbound, createdAt, body, extra = {}) => ({
  id: waId(100 + n), inbound, body, createdAt, origin: inbound ? "client" : "phone", senderName: null, senderIsViewer: false,
  ack: inbound ? null : "READ", media: [], ...extra,
});
const WA_MESSAGES = [
  waMessage(1, true, "2026-10-04T05:10:00.000Z", "Здравствуйте! Интересует бакалавриат в Малайзии.", { origin: "history" }),
  waMessage(2, false, "2026-10-04T05:24:00.000Z", "Здравствуйте! Подскажите, какую специальность рассматриваете?", { origin: "history", ack: null }),
  waMessage(3, true, "2026-10-05T04:02:00.000Z", "Компьютерные науки. Сколько стоит обучение в год?"),
  waMessage(4, false, "2026-10-05T04:15:00.000Z", "Отправил подборку из трёх вузов с ценами.", { ack: "READ" }),
  waMessage(5, false, "2026-10-05T04:30:00.000Z", "Если удобно, пришлю подробности по стоимости.", { origin: "crm", senderName: "Айгерим Синтетическая", ack: "DEVICE" }),
  waMessage(6, true, "2026-10-06T04:12:00.000Z", "Добрый день! А можно поступить без IELTS?"),
  waMessage(7, false, "2026-10-06T04:20:00.000Z", "Да, в двух вузах из подборки есть подготовительный курс английского.", { origin: "crm", senderName: "Айгерим Синтетическая", ack: "READ" }),
  waMessage(8, false, "2026-10-06T05:00:00.000Z", "Проверьте, пожалуйста, список документов.", { origin: "crm", senderName: "Айгерим Синтетическая", ack: "ERROR" }),
  waMessage(9, true, "2026-10-06T07:40:00.000Z", "Спасибо! Жду."),
];
// События CRM в ленте (миграция 432): уже разобранный вид (`parseLeadTimelineEvents`), выдуманные имена.
const WA_EVENTS = [
  { key: "e:stage_changed:1", at: "2026-10-05T04:20:00.000Z", code: "stage_changed", text: "Этап: Квалифицирован · Бермет С.", actorName: "Бермет Синтетическая" },
  { key: "e:task_created:2", at: "2026-10-06T04:30:00.000Z", code: "task_created", text: "Задача: Позвонить завтра", actorName: "Бермет Синтетическая" },
  { key: "e:handoff_completed:4", at: "2026-10-06T06:50:00.000Z", code: "handoff_completed", text: "Передан в поступление · Бермет С.", actorName: "Бермет Синтетическая" },
  { key: "e:owner_changed:3", at: "2026-10-06T06:10:00.000Z", code: "owner_changed", text: "Ответственный: Айгерим С.", actorName: "Бермет Синтетическая" },
];
// Заметки и задачи в той же ленте (26.12.2026, «как в amoCRM»). Всё выдумано.
const WA_NOTES = [
  { id: "ffffffff-8888-4888-8888-000000000001", at: "2026-10-05T04:40:00.000Z", author: "Бермет Синтетическая", body: "Хочет начать в сентябре. Бюджет обсуждают с родителями." },
  { id: "ffffffff-8888-4888-8888-000000000002", at: "2026-10-06T07:45:00.000Z", author: "Айгерим Синтетическая", body: "Пока не берёт, перезвонить вечером." },
];
const WA_TASK_DONE = { key: "e:task_done:5", at: "2026-10-06T07:40:00.000Z", code: "task_done", text: "Задача выполнена: Позвонить завтра", actorName: "Бермет Синтетическая", result: "Пока не берёт, перезвонить вечером." };
// Звонки лида в ленте чата (26.12.2026): то, что отдала бы база, проведённое настоящим `toInboxCalls`. Номер выдуман.
const callRow = (n, fields = {}) => ({
  callId: `ffffffff-7777-4777-8777-${String(n).padStart(12, "0")}`, direction: "out", state: "ended", outcome: "answered", outcomeSource: "webhook",
  startedAt: "2026-10-06T07:00:00+00:00", answeredAt: null, endedAt: null, talkSeconds: null, phone: "+996 555 00 00 01",
  managerName: "Бермет Синтетическая", participants: [{ name: "Бермет Синтетическая", state: "completed" }], recording: "none",
  resultCode: null, resultAt: null, resultByName: null, callbackOn: null, resultEditable: false, ...fields,
});
const WA_CALL_STATE = {
  status: "ready", canSetResult: true, hasMore: false,
  calls: [
    callRow(1, { startedAt: "2026-10-06T07:30:00+00:00", talkSeconds: 125, recording: "available", resultEditable: true }),
    callRow(2, { startedAt: "2026-10-05T13:11:00+00:00", outcome: "missed", resultCode: "no_answer", resultAt: "2026-10-05T13:12:00+00:00" }),
    callRow(3, { startedAt: "2026-10-05T04:30:00+00:00", direction: "in", outcome: "missed", managerName: null }),
  ],
  recordings: { "ffffffff-7777-4777-8777-000000000001": { canListen: true, legs: [{ legId: "ffffffff-7777-4777-8777-000000000101", state: "available" }] } },
};
const waCalls = (state = WA_CALL_STATE, preview = false) => require("../../src/lib/v3/inbox-calls.ts").toInboxCalls(state, preview);
function waChat(overrides = {}) {
  return {
    messages: WA_MESSAGES, hasOlder: false, attempts: [], latestInboundMessageId: waId(109), replyAccess: "allowed",
    stage: { label: "Квалифицирован", phase: "sales" }, events: WA_EVENTS, readAt: WA_READ_AT, pulse: "0000000000000001", ...overrides,
  };
}
function waView({ selected = true, chat = {}, row: index = 0, channelState = "ready", sort = "newest", rows = WA_ROWS, extra = {}, context = {} } = {}) {
  return {
    conversations: rows,
    selected: selected ? {
      ...rows[index], channelState,
      canonicalContext: { leadId: "ffffffff-6666-4666-8666-000000000700", clientId: "ffffffff-6666-4666-8666-000000000701", studentCaseId: null, ...context },
      chat: waChat(chat),
    } : null,
    queueCurrentHref: "/inbox", queueNewestHref: null, queueOlderHref: "/inbox?before_at=x&before_id=y",
    searchQuery: null, tab: "all", tabHrefs: { all: "/inbox", mine: "/inbox?tab=mine" }, sort, sortHrefs: { newest: "/inbox", unanswered: "/inbox?sort=unanswered" }, channelState, listPulse: "0000000000000002",
    ...extra,
  };
}
// Панель лида справа от чата (решение владельца 11.12.2026): данные, которые страница читает по лиду открытого чата.
const WA_LEAD_ID = "ffffffff-6666-4666-8666-000000000700";
const WA_CONDITIONS = {
  leadId: WA_LEAD_ID, organizationId: ORG, revision: 3, serviceLabel: "Полное сопровождение", signingDate: null,
  serviceCostRaw: "1500", serviceCostMinor: 150000, serviceCostCurrency: "USD", paidRaw: "500", paidMinor: 50000, paidCurrency: "USD", paymentNote: "",
  wishesCountries: "Малайзия", wishesStudyFields: "Компьютерные науки", wishesEducationLevel: "", wishesIntakeYear: "", wishesIntakeSeason: "", wishesUniversities: "",
  educationCurrent: "", educationGrade: "", educationMarks: "", educationEnglish: "", educationCertificates: "",
  conditionsBudgetRaw: "4000", conditionsBudgetMinor: 400000, conditionsBudgetCurrency: "USD", conditionsBudgetPeriod: "year",
  conditionsScholarship: "", conditionsNote: "", updatedByMembershipId: null, updatedAt: null, linkedSalesRegister: null,
};
const WA_LEAD_PANE = {
  leadId: WA_LEAD_ID, workflowVersion: "7", name: "Аружан Примерова", phone: "+996555310715", owner: "Айгерим С.", direction: "MY",
  channel: { channel: "instagram_ads", basis: "utm", corrected: false, at: null }, conditions: WA_CONDITIONS, canEdit: true, canRemind: true,
};
const waFile = (id, kindLabel, fileName, mimeType, size) => ({
  mediaId: id, kindLabel, fileName, mimeType, fileSizeLabel: size, state: "available", stateLabel: "", attachable: false,
  previewHref: `/api/v3/communication-media/${id}`, downloadHref: `/api/v3/communication-media/${id}?download=1`,
});
const WA_FILE_MESSAGES = [
  ...WA_MESSAGES,
  waMessage(11, true, "2026-10-06T07:50:00.000Z", "Вот мой паспорт и аттестат.", { media: [waFile("m1", "Аудио", "6bbfa566-0000.ogg", "audio/ogg", "310 КБ"), waFile("m2", "PDF", "Аттестат.pdf", "application/pdf", "1,2 МБ")] }),
  waMessage(12, false, "2026-10-06T07:55:00.000Z", "Договор для подписи.", { origin: "crm", senderName: "Айгерим Синтетическая", media: [waFile("m3", "PDF", "Договор.pdf", "application/pdf", "240 КБ")] }),
];
const WAZZUP_CHAT = {
  messages: [
    waMessage(1, true, "2026-10-06T04:12:00.000Z", "Добрый день! А можно поступить без IELTS?"),
    waMessage(2, false, "2026-10-06T04:20:00.000Z", "Да, в двух вузах из подборки есть подготовительный курс английского.", { origin: "wazzup", ack: null }),
    waMessage(3, true, "2026-10-06T07:40:00.000Z", "Спасибо! Жду список."),
  ],
  hasOlder: false, attempts: [], replyAccess: "receive_only",
};
const waMedia = (n, kindLabel, mimeType, fileName, extra = {}) => ({
  mediaId: waId(300 + n), kindLabel, fileName, mimeType, fileSizeLabel: "212 КБ", state: "available", stateLabel: "Готово",
  previewHref: `/api/v3/communication-media/${waId(300 + n)}`, downloadHref: `/api/v3/communication-media/${waId(300 + n)}?download=1`, attachable: false, ...extra,
});
const MEDIA_CHAT = {
  messages: [
    waMessage(1, true, "2026-10-06T04:12:00.000Z", "", { media: [waMedia(1, "Голосовое сообщение", "audio/ogg", null)] }),
    waMessage(2, true, "2026-10-06T04:14:00.000Z", "Вот договор.", { media: [waMedia(2, "PDF", "application/pdf", "contract-example.pdf")] }),
    waMessage(3, true, "2026-10-06T04:15:00.000Z", "", { media: [waMedia(3, "Word", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "letter-example.docx")] }),
  ],
  hasOlder: false, attempts: [], replyAccess: "allowed",
};
// Поиск «Тимур»: по имени нашёлся один чат, по тексту сообщений — ещё два («Найдено в сообщениях», миграция 431).
const waHit = (n, person, phone, updatedAt, snippet) => ({
  id: waId(n), person, phone, updatedAt, snippet, href: `/inbox?q=%D0%A2%D0%B8%D0%BC%D1%83%D1%80&conversation=${waId(n)}`,
});
const WA_MESSAGE_HITS = [
  waHit(1, "Аружан Примерова", "+996 ••• 31 07 15", "06.10 13:40", "…передайте, что мой брат Тимур тоже хочет поступить, у него есть IELTS 6.5"),
  waHit(6, "Нурсултан Бекмурзаевич Джумабаев-Осмоналиев", "+996 ••• 12 46 64", "04.10 16:45", "Тимур, добрый день! Отправляю вам список документов для подачи в университет, проверьте, пожалуйста, всё ли на месте…"),
];
const PEER_AIKUL = { membershipId: "peer-0001", shortName: "Айкуль С.", fullName: "Айкуль Сыдыкова-Примерова", state: "viewing" };
const PEER_NURLAN = { membershipId: "peer-0002", shortName: "Нурлан Т.", fullName: "Нурлан Тестов", state: "viewing" };
// Все три цвета бейджа ожидания рядом: до 15 минут, с 15-й, с 30-й, часы, дни.
const WA_WAIT_ROWS = [
  waRow(21, "Аружан Примерова", "+996 ••• 31 07 15", "06.10 13:52", "13:52", null, "06.10 13:52", "8 мин"),
  waRow(22, "Тимур Макетов", "+7 ••• 90 12 34", "06.10 13:40", "13:40", null, "06.10 13:40", "20 мин"),
  waRow(23, "Мадина Условная", "+996 ••• 20 46 64", "06.10 13:10", "13:10", null, "06.10 13:10", "45 мин"),
  { ...waRow(24, "Жанна Вымыслова", null, "06.10 09:58", "09:58", null, "06.10 09:58", "4 ч"), channel: "instagram" },
  waRow(25, "Эльдар Эскизов", "+996 ••• 12 46 64", "03.10 10:20", "03.10", null, "03.10 10:20", "3 дн"),
  waRow(26, "Нурия Образцова", "+996 ••• 77 03 58", "03.10 09:00", "03.10", null),
];
const WA_TAB_HREFS = { all: "/inbox", mine: "/inbox?tab=mine" };
const WA_ANSWERED_ROWS = WA_ROWS.map((item) => ({ ...item, waitingSince: null, waitingSinceIso: null, awaitingReplyFor: null }));
const INBOX_SCENARIOS = {
  chat: { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed" } }) },
  // Instagram (476): тот же помощник, что в WhatsApp, без ночного автоответчика; в списке и шапке фото со значком Instagram.
  "chat-instagram": {
    search: { conversation: waId(4) }, inbox: waView({ row: 3, chat: { replyAccess: "allowed", channel: "instagram" } }),
    leadPane: { ...WA_LEAD_PANE, name: "Мадина Условная", phone: null },
  },
  // Присутствие других сотрудников в диалоге (готовый список вместо Realtime; сеть этот стенд не проверяет).
  "chat-presence": { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed" } }), presencePreview: [PEER_AIKUL] },
  "chat-presence-typing": { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed" } }), presencePreview: [{ ...PEER_AIKUL, state: "typing" }, PEER_NURLAN] },
  "chat-long-name": { search: { conversation: waId(6) }, inbox: waView({ row: 5 }) },
  // Диалог привязан к делу студента, но не к лиду: ссылка шапки — «Открыть дело» (адрес `/profile?case=`).
  "chat-no-lead": { search: { conversation: WA_CONVERSATION }, inbox: waView({ context: { leadId: null, studentCaseId: null } }), leadPane: null },
  "chat-case-only": { search: { conversation: WA_CONVERSATION }, inbox: waView({ context: { leadId: null, studentCaseId: caseId(1) } }) },
  list: { search: {}, inbox: waView({ selected: false }) },
  "list-answered": { search: {}, inbox: waView({ selected: false, rows: WA_ANSWERED_ROWS, extra: { queueOlderHref: null } }) },
  "list-unanswered": { search: { sort: "unanswered" }, inbox: waView({ selected: false, sort: "unanswered" }) },
  "list-waits": { search: {}, inbox: waView({ selected: false, rows: WA_WAIT_ROWS, extra: { queueOlderHref: null } }) },
  "list-mine": { search: { tab: "mine" }, inbox: waView({ selected: false, rows: WA_ROWS.slice(0, 3), extra: { tab: "mine", tabHrefs: WA_TAB_HREFS, queueOlderHref: null } }) },
  empty: { search: {}, inbox: waView({ selected: false, rows: [], extra: { queueOlderHref: null } }) },
  // Куратор (28.12.2026): сервер отдаёт только чаты его студентов и не даёт вкладок.
  "list-curator": { search: {}, inbox: waView({ selected: false, rows: WA_ROWS.slice(0, 2), extra: { tabHrefs: null, queueOlderHref: null } }) },
  "empty-curator": { search: {}, inbox: waView({ selected: false, rows: [], extra: { tabHrefs: null, queueOlderHref: null } }) },
  "list-message-hits": { search: { q: "Тимур" }, inbox: waView({ selected: false, rows: [WA_ROWS[2]], extra: { searchQuery: "Тимур", queueOlderHref: null, messageHits: WA_MESSAGE_HITS } }) },
  "empty-filtered": { search: { q: "Нет такого" }, inbox: waView({ selected: false, rows: [], extra: { searchQuery: "Нет такого", queueOlderHref: null } }) },
  "empty-paged": { search: { before_at: "2026-10-01T00:00:00.000Z", before_id: waId(1) }, inbox: waView({ selected: false, rows: [], extra: { queueOlderHref: null, queueNewestHref: "/inbox" } }) },
  "not-connected": { search: {}, inbox: waView({ selected: false, rows: [], channelState: "not_connected", extra: { queueOlderHref: null } }) },
  "list-attention": { search: {}, inbox: waView({ selected: false, channelState: "attention" }) },
  "chat-attention": { search: { conversation: WA_CONVERSATION }, inbox: waView({ channelState: "attention", chat: { replyAccess: "attention" } }) },
  "no-client-message": { search: { conversation: waId(2) }, inbox: waView({ row: 1, chat: { messages: [waMessage(1, false, "2026-10-06T05:00:00.000Z", "Здравствуйте! Это EVO Admissions, вы оставляли заявку на сайте.")], latestInboundMessageId: null, replyAccess: "no_client_message", stage: null } }) },
  "no-permission": { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "no_permission" } }) },
  "chat-media": { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: MEDIA_CHAT }) },
  get "chat-feed"() { return { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed", calls: waCalls(), events: [...WA_EVENTS, WA_TASK_DONE], notes: WA_NOTES, noteComposer: { leadId: WA_LEAD_ID, requestId: "ffffffff-8888-4888-8888-000000000009" } } }) }; },
  get "chat-calls"() { return { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed", calls: waCalls() } }) }; },
  get "chat-calls-preview"() { return { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "preview", calls: waCalls(WA_CALL_STATE, true) } }) }; },
  get "chat-calls-failed"() { return { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed", calls: waCalls({ status: "unavailable" }) } }) }; },
  "chat-files": { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { messages: WA_FILE_MESSAGES } }) },
  // Нет права править и напоминать, ни канала, ни телефона: в панели только то, что есть.
  "chat-lead-readonly": {
    search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: { replyAccess: "allowed" } }),
    leadPane: { ...WA_LEAD_PANE, canEdit: false, canRemind: false, phone: null, channel: null, conditions: { ...WA_CONDITIONS, wishesCountries: "", wishesStudyFields: "" } },
  },
  "wazzup-read-only": { search: { conversation: WA_CONVERSATION }, inbox: waView({ chat: WAZZUP_CHAT }) },
  "wazzup-attention": { search: { conversation: WA_CONVERSATION }, inbox: waView({ channelState: "attention", chat: WAZZUP_CHAT }) },
};

// Пакет фото в чате: сцены в отдельном файле.
Object.assign(INBOX_SCENARIOS, require("./chats-next-album-fixtures.cjs")({ waId, waMessage, waView, conversation: WA_CONVERSATION }));

module.exports = {
  ORG, ME, ACTORS, READ_AT, ALL_ROWS, ANSWERED_ROWS, caseId, threadPage, quietThreadPage, SLOT_ID, TASK_ID, QUEUE_ROW, MESSAGES_SCENARIOS,
  FIXTURE_NOW, WA_READ_AT, WA_CONVERSATION, WA_LEAD_PANE, waId, WA_ROWS, waView, INBOX_SCENARIOS, WAZZUP_CHAT,
};
