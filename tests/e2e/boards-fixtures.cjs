"use strict";

/**
 * СИНТЕТИЧЕСКИЕ данные и подмены границ данных и прав для рендера досок
 * (tests/e2e/boards-static-render.cjs). Имена, числа и дела выдуманы для
 * проверки вёрстки и не являются записями EVO. Модуль не зависит от Node:
 * тот же файл собирается в браузерный бандл гидратации (`--hydrate`), чтобы
 * сервер и браузер строили одинаковое дерево.
 */

const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ACTOR = {
  authUserId: "bbbbbbbb-7777-4777-8777-000000000001", profileId: "bbbbbbbb-7777-4777-8777-000000000002",
  membershipId: "bbbbbbbb-7777-4777-8777-000000000003", organizationId: ORG,
  displayName: "Администратор (синтетический)", systemRole: "admin", platformAccessVersion: 1, assignments: [],
  permissionKeys: [], email: "synthetic@example.invalid", presentationRole: null,
};
// «Новый вид» выбирает переключатель и только настоящий администратор: сценарии проверяют ещё сотрудника и просмотр роли.
const ACTORS = {
  admin: ACTOR,
  staff: { ...ACTOR, systemRole: "staff", permissionKeys: ["lead.sales.workflow.manage", "staff.task.read", "lead.read"] },
  preview: { ...ACTOR, presentationRole: "sales" },
  // Продавец, который сам стоит в списке ответственных («Менеджер Первый»).
  seller: { ...ACTOR, systemRole: "staff", membershipId: "aaaaaaaa-1111-4111-8111-000000000001", permissionKeys: ["lead.sales.workflow.manage", "staff.task.read", "lead.read"] },
};
let currentActor = ACTOR;
function setActor(kind) {
  currentActor = ACTORS[kind] ?? ACTOR;
}
const OWNER_A = "aaaaaaaa-1111-4111-8111-000000000001";
const OWNER_B = "aaaaaaaa-1111-4111-8111-000000000002";
const OWNERS = [
  { membershipId: OWNER_A, displayLabel: "Менеджер Первый" },
  { membershipId: OWNER_B, displayLabel: "Менеджер Второй" },
];
const leadId = (n) => `dddddddd-3333-4333-8333-${String(n).padStart(12, "0")}`;
const caseId = (n) => `cccccccc-2222-4222-8222-${String(n).padStart(12, "0")}`;

// Даты считаются от сегодняшнего дня в Бишкеке, как на сервере. «Сейчас»
// округлено до полудня по Бишкеку: сервер и браузер при гидратации получают
// одни и те же отметки времени.
const DAY = 86_400_000;
const BISHKEK_OFFSET = 6 * 3_600_000;
const NOW = Math.floor((Date.now() + BISHKEK_OFFSET) / DAY) * DAY + 12 * 3_600_000 - BISHKEK_OFFSET;
const bishkekDate = (offsetDays) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Bishkek", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(NOW + offsetDays * DAY));
const ago = (days) => new Date(NOW - days * DAY).toISOString();

function lead(n, fields) {
  const { owner = OWNER_A, ...rest } = fields;
  const ownerRow = OWNERS.find((row) => row.membershipId === owner);
  return {
    organizationId: ORG, leadId: leadId(n), clientId: null, clientDisplayName: null, clientEmail: null, clientPhone: null,
    currentOwnerMembershipId: ownerRow ? owner : null, currentOwnerDisplayName: ownerRow?.displayLabel ?? null,
    stageKey: "new", sourceKey: "website", lifecycleState: "open", nextActionText: null, nextActionDueDate: null,
    workflowVersion: "3", isConnected: false, openDuplicateCandidateCount: 0, linkedStudentCaseCount: 0,
    linkedConversationCount: 0, createdAt: ago(20), updatedAt: ago(1), stageEnteredAt: ago(2), latestNote: null,
    ...rest,
  };
}

const SALES_ROWS = [
  lead(1, { clientDisplayName: "Айжан Примерова", stageKey: "new", nextActionText: "Позвонить и уточнить страну", nextActionDueDate: bishkekDate(-2), stageEnteredAt: ago(4) }),
  lead(2, { clientDisplayName: "Тимур Образцов", stageKey: "new", nextActionText: "Отправить подборку программ", nextActionDueDate: bishkekDate(0), stageEnteredAt: ago(1), owner: OWNER_B }),
  lead(3, { clientDisplayName: "Абитуриент с очень длинным двойным именем Нурсултан-Бекмурза Тестов", stageKey: "new", stageEnteredAt: ago(0), owner: null }),
  lead(4, { clientEmail: "parent@example.invalid", stageKey: "no_answer", nextActionText: "Написать в WhatsApp после 18:00", nextActionDueDate: bishkekDate(3), stageEnteredAt: ago(6) }),
  lead(5, { clientDisplayName: "Элина Демо", stageKey: "no_answer", nextActionText: "Повторный звонок родителям", nextActionDueDate: bishkekDate(-5), stageEnteredAt: ago(12), owner: OWNER_B,
    latestNote: { id: "ffffffff-5555-4555-8555-000000000001", body: "Родители просят сравнить Малайзию и Китай по стоимости. Перезвонить после консультации.", authorDisplayName: "Менеджер Второй", createdAt: ago(1) } }),
  lead(6, { clientDisplayName: "Бекзат Тестов", stageKey: "qualified", nextActionText: "Подготовить договор", nextActionDueDate: bishkekDate(1), stageEnteredAt: ago(3) }),
  lead(7, { clientDisplayName: "Айгерим Условная", stageKey: "qualified", nextActionText: "Дождаться первой оплаты", nextActionDueDate: bishkekDate(0), stageEnteredAt: ago(9) }),
  lead(8, { clientDisplayName: "Данияр Макетов", stageKey: "meeting_scheduled", nextActionText: "Встреча в офисе, взять аттестат", nextActionDueDate: bishkekDate(2), stageEnteredAt: ago(2), owner: OWNER_B }),
  lead(9, { clientDisplayName: "Камила Черновик", stageKey: "meeting_completed", nextActionText: "Отправить итоги встречи", nextActionDueDate: bishkekDate(-1), stageEnteredAt: ago(5) }),
  lead(10, { clientPhone: "+996 000 000 010", stageKey: "meeting_completed", stageEnteredAt: ago(15), owner: null }),
  lead(11, { clientDisplayName: "Руслан Прототипов", stageKey: "potential", nextActionText: "Согласовать дату подписания договора с семьёй", nextActionDueDate: bishkekDate(7), stageEnteredAt: ago(21) }),
  lead(12, { clientDisplayName: "Санжар Эскизов", stageKey: "potential", nextActionText: "Прислать реквизиты для оплаты", nextActionDueDate: bishkekDate(0), stageEnteredAt: ago(8), owner: OWNER_B }),
  // Переданные (производная колонка по доказательству передачи).
  lead(13, { clientDisplayName: "Алина Переданная", stageKey: "qualified", stageEnteredAt: ago(30) }),
  lead(14, { clientDisplayName: "Мээрим Выпускница", stageKey: "qualified", nextActionText: "Передать куратору пакет", nextActionDueDate: bishkekDate(-3), stageEnteredAt: ago(40), owner: OWNER_B }),
];
const HANDED = new Set([leadId(13), leadId(14)]);

// Настоящий объём: 34 лида в «Новом», колонка прокручивается внутри себя.
const FIRST = ["Айжан", "Тимур", "Элина", "Бекзат", "Айгерим", "Данияр", "Камила", "Руслан", "Санжар", "Мээрим", "Нурлан", "Асель"];
const LAST = ["Примерова", "Образцов", "Демо", "Тестов", "Условная", "Макетов", "Черновик", "Прототипов", "Эскизов", "Синтетический"];
const ACTIONS = ["Позвонить и уточнить страну", "Отправить подборку программ", "Написать в WhatsApp", "Повторный звонок родителям", "Подготовить договор", null];
const VOLUME_STAGES = [["new", 34], ["no_answer", 10], ["qualified", 6], ["meeting_scheduled", 4], ["meeting_completed", 3], ["potential", 3]];
const VOLUME_ROWS = [
  ...VOLUME_STAGES.flatMap(([stageKey, total], stageIndex) => Array.from({ length: total }, (_, index) => {
    const n = 100 + stageIndex * 40 + index;
    const action = ACTIONS[n % ACTIONS.length];
    const dueOffset = [-3, 0, 2, -1, 5][n % 5];
    return lead(n, {
      clientDisplayName: `${FIRST[n % FIRST.length]} ${LAST[(n * 7) % LAST.length]}`,
      stageKey,
      nextActionText: action,
      nextActionDueDate: action ? bishkekDate(dueOffset) : null,
      stageEnteredAt: ago(n % 17),
      owner: n % 3 === 0 ? OWNER_B : n % 3 === 1 ? OWNER_A : null,
      // Сегодняшний звонок без имени: самый широкий день («Сегодня 12:00») рядом с широким номером.
      ...(n === 101 ? { clientDisplayName: null, clientPhone: "+998 90 888 80 88", createdAt: ago(0) } : {}),
    });
  })),
  ...SALES_ROWS.slice(12),
];

const CURATOR_A = "aaaaaaaa-1111-4111-8111-000000000011";
const CURATOR_B = "aaaaaaaa-1111-4111-8111-000000000012";
function row(n, fields) {
  return {
    studentCaseId: caseId(n), studentDisplayName: "", targetCountry: null, primaryInstitutionName: null,
    currentCuratorMembershipId: CURATOR_A, currentCuratorDisplayName: "Куратор Один", pipelineStage: "new",
    awaitingAck: false, overdue: false, needsReply: false, intakeLabel: null, ...fields,
  };
}
const CURATOR_TWO = { currentCuratorMembershipId: CURATOR_B, currentCuratorDisplayName: "Куратор Два" };
// «Успешно завершённые» (26.12.2026 — Малайзия, 27.12.2026 — все доски): дела, закрытые «Поступил». У Чехии шага «Прибыл» нет.
const COMPLETED_ROWS = [
  row(21, { studentDisplayName: "Жибек Финальная", targetCountry: "MY", primaryInstitutionName: "Taylor's University", pipelineStage: "arrived", intakeLabel: "Осень 2026" }),
  row(22, { studentDisplayName: "Азамат Приехавший", targetCountry: "MY", primaryInstitutionName: "UCSI University", pipelineStage: "visa", ...CURATOR_TWO }),
  row(23, { studentDisplayName: "Адель Выпускная", targetCountry: "CN", primaryInstitutionName: "Уханьский университет", pipelineStage: "arrived" }),
  row(24, { studentDisplayName: "Нурай Пражская", targetCountry: "CZ", pipelineStage: "predeparture" }),
];
const ADMISSIONS_ROWS = [
  row(1, { studentDisplayName: "Айжан Примерова", targetCountry: "CN", primaryInstitutionName: "Пекинский университет языка и культуры", pipelineStage: "new", awaitingAck: true, intakeLabel: "Осень 2027" }),
  row(2, { studentDisplayName: "Тимур Образцов", targetCountry: "MY", pipelineStage: "new", ...CURATOR_TWO }),
  row(3, { studentDisplayName: "Нурсултан-Бекмурза Тестов с длинным именем", targetCountry: "CN", primaryInstitutionName: "Шанхайский университет", pipelineStage: "shortlist", overdue: true, intakeLabel: "Весна 2026" }),
  row(4, { studentDisplayName: "Элина Демо", targetCountry: "AE", pipelineStage: "documents", needsReply: true, ...CURATOR_TWO }),
  row(5, { studentDisplayName: "Бекзат Тестов", targetCountry: "TR", primaryInstitutionName: "Bilkent University", pipelineStage: "documents" }),
  row(6, { studentDisplayName: "Айгерим Условная", targetCountry: "MY", primaryInstitutionName: "UCSI University", pipelineStage: "ready_to_submit", overdue: true, needsReply: true, intakeLabel: "Пока не определился" }),
  row(7, { studentDisplayName: "Данияр Макетов", targetCountry: "CN", pipelineStage: "awaiting_decision" }),
  row(8, { studentDisplayName: "Камила Черновик", targetCountry: "CN", primaryInstitutionName: "Уханьский университет", pipelineStage: "confirmed", ...CURATOR_TWO }),
  row(9, { studentDisplayName: "Руслан Прототипов", targetCountry: "MY", pipelineStage: "visa", overdue: true }),
  row(10, { studentDisplayName: "Санжар Эскизов", targetCountry: "CN", pipelineStage: "visa", awaitingAck: true }),
  row(11, { studentDisplayName: "Мээрим Выпускница", targetCountry: "AE", pipelineStage: "predeparture" }),
  row(12, { studentDisplayName: "Алина Переданная", targetCountry: "TR", pipelineStage: "arrived", ...CURATOR_TWO }),
];

/**
 * Положение дел на доске поступления, как у сервера после 251: этап, «убрано»
 * и версия положения (+1 при каждом перемещении). Подменённое действие
 * перемещения ведёт его, как `move_case_pipeline_v2`: с ожидаемой версией
 * отказывает `moved` и называет текущее положение. `moveElsewhere` — чужое
 * перемещение (другой сотрудник) для сценария отказа отмены.
 */
// Объёмная доска поступления (прод 26.11: «Документы» — 66 дел): 41 дело в «Документах», остальное как у обычной доски.
const ADMISSIONS_VOLUME_ROWS = [
  ...ADMISSIONS_ROWS,
  ...Array.from({ length: 39 }, (_, index) => row(100 + index, {
    studentDisplayName: `Студент Объёмный ${index + 1}`, targetCountry: index % 3 === 0 ? "MY" : "CN", pipelineStage: "documents",
    intakeLabel: index % 4 === 0 ? "Осень 2027" : null, ...(index % 2 ? CURATOR_TWO : {}),
  })),
];
// Доска для замера поиска (`--hydrate-search`, 05.12.2026): до 400 выдуманных дел с длинными именами, кураторами, странами,
// вузами, наборами, отметками и тегами, большая часть — в «Документах», как на проде. Выбирается строками `admissions-<N>`.
const PERF_FIRST = ["Айсулуу", "Курманжан", "Толгонай", "Нурбек", "Асылбек", "Айдана", "Бекжан", "Мээрим", "Aibek", "Aidana", "Temirlan", "Zhyldyz"];
const PERF_LAST = ["Примерова Тестовна", "Образцова Демовна", "Макетов Условный", "Черновикова", "Эскизов-Прототипов", "Testov", "Primerova",
  "Obraztsova Uulu", "Шаблонов Нурбекович", "Выдуманова Айсулуу Эсеновна"];
const PERF_STAGES = ["new", "shortlist", "documents", "documents", "documents", "documents", "documents", "ready_to_submit", "awaiting_decision",
  "confirmed", "visa", "predeparture"];
const PERF_COUNTRIES = ["CN", "MY", "IT", "CZ", "PL", "MY"];
const PERF_INSTITUTIONS = [null, "UCSI University", "INTI International University", null, "Шанхайский университет", "Politecnico di Milano"];
const PERF_INTAKES = ["Осень 2027", null, "Весна 2027", "Зима 2027", "Следующий год"];
const PERF_TAGS = [{ id: "dddddddd-5555-4555-8555-000000000001", name: "Контрагент Альфа" }, { id: "dddddddd-5555-4555-8555-000000000002", name: "Грант" },
  { id: "dddddddd-5555-4555-8555-000000000003", name: "Родители платят частями" }];
const PERF_ROWS = Array.from({ length: 400 }, (_, index) => row(1000 + index, {
  studentDisplayName: `${PERF_LAST[index % PERF_LAST.length]} ${PERF_FIRST[(index * 7) % PERF_FIRST.length]} ${index + 1}`,
  targetCountry: PERF_COUNTRIES[index % PERF_COUNTRIES.length], primaryInstitutionName: PERF_INSTITUTIONS[index % PERF_INSTITUTIONS.length],
  pipelineStage: PERF_STAGES[(index * 5) % PERF_STAGES.length], intakeLabel: PERF_INTAKES[index % PERF_INTAKES.length],
  overdue: index % 9 === 0, needsReply: index % 11 === 0, awaitingAck: index % 13 === 0, ...(index % 2 ? CURATOR_TWO : {}),
}));
const perfFacts = (ids) => new Map(ids.map((id, index) => [id.toLowerCase(), {
  studentCaseId: id.toLowerCase(), tags: PERF_TAGS.slice(0, index % 4), openTasks: index % 3, cabinet: index % 2 ? "signed_in" : "never",
}]));
const pipeline = new Map([...ADMISSIONS_VOLUME_ROWS, ...PERF_ROWS].map((one) => [one.studentCaseId, { stage: one.pipelineStage, hidden: false, version: 1 }]));
const pipelineCalls = [];
function movePipeline(input) {
  pipelineCalls.push(input);
  const current = pipeline.get(input.studentCaseId);
  const base = { requestId: input.requestId, studentCaseId: input.studentCaseId };
  if (!current) return { ...base, status: "invalid", pipelineStage: null, pipelineHidden: null, pipelineVersion: null };
  if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
    return { ...base, status: "moved", pipelineStage: current.stage, pipelineHidden: current.hidden, pipelineVersion: current.version };
  }
  const next = input.remove ? { ...current, hidden: true } : { ...current, stage: input.stage, hidden: false };
  const changed = next.stage !== current.stage || next.hidden !== current.hidden;
  const saved = { ...next, version: current.version + (changed ? 1 : 0) };
  pipeline.set(input.studentCaseId, saved);
  return { ...base, status: "saved", pipelineStage: saved.stage, pipelineHidden: saved.hidden, pipelineVersion: saved.version };
}
function moveElsewhere(studentCaseId, stage) {
  const current = pipeline.get(studentCaseId);
  pipeline.set(studentCaseId, { stage, hidden: false, version: current.version + 1 });
}
// Браузер гидратации: сценарий зовёт чужое перемещение, читает вызовы и
// задерживает ответ (`delayMs`), чтобы увидеть доску до ответа сервера.
const boardsFixture = { moveElsewhere, pipelineCalls, delayMs: 0, eligibility: null };
globalThis.__boardsFixture = boardsFixture;

/**
 * Какой набор лидов читает доска (обычный или объёмный `sales-volume`) и
 * подтверждает ли подменённое серверное действие сохранение решения (только
 * в браузерной гидратации: там проверяется панель после обновления).
 */
const state = { salesRows: SALES_ROWS, saveSucceeds: false, versions: new Map(), closed: new Map(), truncated: false, pagesRead: 0, unsorted: null, photos: false };
// Чтения, которые настоящие источники просмотру роли не отдают: прочитай их страница — рендер сценария упадёт.
function refusePreview(what) {
  if (currentActor === ACTORS.preview) throw new Error(`preview read: ${what}`);
}

// «Закрытые лиды» (246): три закрытых раньше и те, что закрыты в сценарии.
// Закрытый лид, как в RPC доски (lifecycle_state = 'open'), с доски уходит.
const CLOSED_BEFORE = [
  { leadId: leadId(20), name: "Нурлан Закрытов", ownerName: "Менеджер Первый", stageKey: "no_answer", workflowVersion: "4",
    closedAt: ago(2), reason: "no_response", note: null, closedByName: "Менеджер Первый", canManage: true },
  { leadId: leadId(21), name: "Асель Отказова", ownerName: "Менеджер Второй", stageKey: "qualified", workflowVersion: "6",
    closedAt: ago(5), reason: "other", note: "Решила поступать через родственников в Казани", closedByName: "Менеджер Второй", canManage: true },
  { leadId: leadId(22), name: "Эркин Дубликатов", ownerName: null, stageKey: "new", workflowVersion: "2",
    closedAt: ago(9), reason: "duplicate", note: null, closedByName: "Администратор (синтетический)", canManage: true },
];
function closedRows() {
  const now = [...state.closed.entries()].map(([id, closure]) => {
    const one = state.salesRows.find((row) => row.leadId === id);
    return { leadId: id, name: one?.clientDisplayName ?? null, ownerName: one?.currentOwnerDisplayName ?? null,
      stageKey: one?.stageKey ?? "new", workflowVersion: one?.workflowVersion ?? "1", closedByName: ACTOR.displayName, canManage: true, ...closure };
  });
  return [...now.reverse(), ...CLOSED_BEFORE];
}
// Сохранённое решение, как на сервере, поднимает версию лида: следующее
// чтение доски её отдаёт, и форма пересоздаётся с новой версией.
const withVersion = (one) => (state.versions.has(one.leadId) ? { ...one, ...state.versions.get(one.leadId) } : one);
// Срок, как у RPC доски: переданного лида фильтр не исключает — он тоже
// приходит в чтении и попадает в свёрнутую колонку «Переданы».
function matchesDue(one, dueFilter) {
  const today = bishkekDate(0);
  if (dueFilter === "overdue") return one.nextActionDueDate !== null && one.nextActionDueDate < today;
  if (dueFilter === "due_today") return one.nextActionDueDate === today;
  if (dueFilter === "unscheduled") return one.nextActionDueDate === null;
  return true;
}
// Перекошенная доска (прод 24.10): все лиды в «Новый», остальные этапы пусты — с открытой панелью
// пустые этапы стоят рейками, а единственная колонка раскладывает карточки сеткой.
const LOPSIDED_ROWS = VOLUME_ROWS.filter((row) => row.stageKey === "new" || row.stageKey === "handed_off").slice(0, 34);
function selectSalesRows(kind) {
  state.salesRows = kind === "volume" ? VOLUME_ROWS : kind === "lopsided" ? LOPSIDED_ROWS : SALES_ROWS;
  state.admissionsVolume = kind === "admissions-volume";
  state.admissionsCount = Number(/^admissions-(\d+)$/u.exec(kind)?.[1] ?? 0);
  // «Усечённое чтение»: страницы лидов не кончаются (`hasNext` всегда истина), чтение останавливается на пределе страниц, как при 4000+ лидов.
  state.truncated = kind === "truncated";
  state.pagesRead = 0;
}
function setSaveSucceeds(value) {
  state.saveSucceeds = value;
}

// --- подмена границ данных и прав --------------------------------------------
const PHOTO_URL = "/api/v3/inbox/conversations/99999999-5555-4555-8555-000000000101/avatar?v=0123456789abcdef";
const STUBS = {
  "@/lib/platform-guards": {
    requireV3PageActor: async () => currentActor,
    requirePlatformStaffActor: async () => currentActor,
  },
  "@/lib/platform-sales": {
    // Поиск RPC здесь — подстрока по имени, контакту и действию: достаточно,
    // чтобы показать доску с пустыми этапами.
    listPlatformSalesLeads: async (actor, options = {}) => {
      // Усечённое чтение: первая страница — лиды, дальше пустые страницы с новым курсором, пока чтение не упрётся в предел страниц.
      const page = options.cursor ? (state.pagesRead += 1) : (state.pagesRead = 0);
      const hide = state.truncated && page > 0;
      return {
        rows: hide ? [] : (options.query
          ? state.salesRows.filter((one) => [one.clientDisplayName, one.clientEmail, one.clientPhone, one.nextActionText]
            .some((value) => value?.toLocaleLowerCase("ru-RU").includes(options.query.toLocaleLowerCase("ru-RU"))))
          : state.salesRows).filter((one) => !state.closed.has(one.leadId) && matchesDue(one, options.dueFilter ?? "all")).map(withVersion),
        hasNext: state.truncated,
        nextCursor: state.truncated ? { updatedAt: "2026-09-01T00:00:00.000Z", id: `truncated-cursor-${page}` } : null,
      };
    },
    // Все страницы одним чтением (миграция 372): та же выборка; обрезку на последней странице сообщает сама база.
    listAllPlatformSalesLeads: async (actor, options = {}) => ({
      rows: (options.query
        ? state.salesRows.filter((one) => [one.clientDisplayName, one.clientEmail, one.clientPhone, one.nextActionText]
          .some((value) => value?.toLocaleLowerCase("ru-RU").includes(options.query.toLocaleLowerCase("ru-RU"))))
        : state.salesRows).filter((one) => !state.closed.has(one.leadId) && matchesDue(one, options.dueFilter ?? "all")).map(withVersion),
      truncated: state.truncated,
    }),
    listPlatformSalesOwnerOptions: async () => ({ rows: OWNERS, hasNext: false, nextCursor: null }),
    // Та же форма, что у настоящего координатора: чтение доски и сотрудников.
    readPlatformSalesPipeline: async (actor, readers) => ({
      board: await readers.board(actor), ownerOptions: await readers.owners(actor), canCreateLead: true,
    }),
  },
  "@/lib/v3/sales-handoff-source": { readCompletedSalesHandoffs: async () => { refusePreview("передачи"); return HANDED; } },
  // Партнёры в «Сотрудничестве»: как настоящее чтение — `null` тому, кому они не открыты; в этих замерах партнёров нет.
  "@/lib/v3/b2b-source": { readB2bFunnel: async (actor) => (actor.systemRole === "admin" ? { status: "ready", value: [] } : null) },
  // «Неразобранное»: по умолчанию пусто, чтобы прежние замеры доски не менялись; строки задаёт `setUnsorted`.
  "@/lib/v3/sales-unsorted-source": {
    readSalesUnsorted: async () => { refusePreview("«Неразобранное»"); return state.unsorted; },
    // Поиск по номеру — в базе (`staff_sales_unsorted_phone_v1`); здесь номеров у колонки нет.
    readSalesUnsortedPhoneMatches: async () => { refusePreview("«Неразобранное»"); return new Set(); },
  },
  // Фото лидов и чатов «Неразобранного» (29.12.2026): по умолчанию `null`, как у смотрящего без переписки, чтобы прежние замеры
  // доски не менялись; `setPhotos(true)` даёт фото лиду 1 и первому из спрошенных чатов.
  "@/lib/v3/lead-photos-source": { readFunnelPhotos: async (_actor, leadIds, conversationIds) => (state.photos ? {
    byLead: new Map(leadIds.includes(leadId(1)) ? [[leadId(1), PHOTO_URL]] : []),
    byConversation: new Map(conversationIds.slice(0, 1).map((conversation) => [conversation, PHOTO_URL])),
  } : null) },
  "@/lib/sales-unsorted-actions": {
    takeUnsortedLeadAction: async (previous) => previous, takeUnsortedLeadToStageAction: async () => ({ status: "unavailable" }),
  },
  // «Рассылка» (кнопка у администратора): на стендах досок действия ничего не читают и не пишут; кому можно писать
  // (чтение «Выбора») сценарий задаёт сам (`__boardsFixture.eligibility`), иначе чтение отказывает.
  "@/lib/funnel-broadcast-actions": {
    ...Object.fromEntries(["readFunnelBroadcastStateAction", "createFunnelBroadcastAction", "controlFunnelBroadcastAction", "setFunnelBroadcastEnabledAction"]
      .map((name) => [name, async () => ({ ok: false, code: "unavailable" })])),
    readFunnelBroadcastEligibilityAction: async () => (boardsFixture.eligibility ? { ok: true, value: boardsFixture.eligibility } : { ok: false, code: "unavailable" }),
  },
  "@/lib/platform-sales-actions": {
    updatePlatformSalesWorkflowAction: async (previous, form) => {
      if (!state.saveSucceeds) return previous;
      const version = String(Number(form.get("expected_version")) + 1);
      const cleared = form.get("clear_next_action") === "true";
      state.versions.set(String(form.get("lead_id")), {
        workflowVersion: version,
        stageKey: String(form.get("stage_key")),
        nextActionText: cleared ? null : String(form.get("next_action_text") || "") || null,
        nextActionDueDate: cleared ? null : String(form.get("next_action_due_date") || "") || null,
      });
      return { ...previous, status: "saved", version, changedAt: new Date().toISOString() };
    },
  },
  "@/lib/platform-manual-lead-actions": { createManualLeadAction: async (previous) => previous },
  // «Закрыть лид» / «Вернуть в работу»: подменённое действие записывает
  // закрытие в состояние сценария и отвечает квитанцией, как сервер.
  "@/lib/platform-closure-actions": {
    leadClosureAction: async (previous, form) => {
      const id = String(form.get("lead_id"));
      const closed = form.get("closed") === "true";
      const changedAt = new Date(NOW).toISOString();
      const reason = closed ? String(form.get("reason")) : null;
      const note = closed ? String(form.get("note") || "") || null : null;
      if (closed) state.closed.set(id, { reason, note, closedAt: changedAt });
      else state.closed.delete(id);
      return { status: "saved", requestId: globalThis.crypto.randomUUID(), message: closed ? "Лид закрыт." : "Лид снова в работе.",
        receipt: { leadId: id, lifecycle: closed ? "closed" : "open", reason, note, workflowVersion: String(form.get("expected_version")), changedAt } };
    },
    caseClosureAction: async (previous) => ({ ...previous, status: "unavailable", message: "Не удалось подтвердить. Повторите: повтор не выполнит действие дважды." }),
    caseCompletionCheckAction: async () => ({ status: "ready", version: "1" }),
  },
  "@/lib/platform-closure": {
    parseClosedLeadsCursor: (value) => (typeof value === "string" && value !== "" ? value : null),
    readClosedLeads: async () => ({ rows: closedRows(), nextCursor: null }),
  },
  "@/lib/platform-admissions-pipeline": {
    // Чтение доски — положение из того же состояния, что ведёт перемещение.
    // Фильтр «Страна» — как у настоящего чтения (Э8.11: на телефоне первый
    // этап раздела бывает пуст).
    readAdmissionsPipelineBoard: async (_actor, filters = {}) => ({
      rows: (state.admissionsCount ? PERF_ROWS.slice(0, state.admissionsCount) : state.admissionsVolume ? ADMISSIONS_VOLUME_ROWS : ADMISSIONS_ROWS).filter((one) => !pipeline.get(one.studentCaseId).hidden)
        .filter((one) => !filters.country || one.targetCountry === filters.country)
        .map((one) => ({ ...one, pipelineStage: pipeline.get(one.studentCaseId).stage })),
      truncated: false,
    }),
    readAdmissionsCompletedCases: async (_actor, filters = {}) => ({ rows: COMPLETED_ROWS.filter((one) => (!filters.country || one.targetCountry === filters.country)
      && (filters.direction !== "EUROPE" || ["IT", "CZ", "PL", "AT", "DE"].includes(one.targetCountry))), truncated: false }),
  },
  // Теги и сведения доски (397): у доски замера поиска — теги на карточках; у остальных сценариев, как прежде без базы, сведений нет.
  "@/lib/v3/case-tags-source": {
    readAdmissionsBoardFacts: async (_actor, ids) => (state.admissionsCount ? perfFacts(ids) : null),
    readCaseTagOptions: async () => (state.admissionsCount ? PERF_TAGS.map((tag) => ({ ...tag, cases: 1 })) : []),
  },
  "@/lib/platform-admissions-pipeline-actions": {
    moveCasePipelineAction: async (input) => {
      if (boardsFixture.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, boardsFixture.delayMs));
      return movePipeline(input);
    },
  },
  "@/lib/server/student-portal-curator-options": {
    listStudentPortalActiveCurators: async () => [
      { membershipId: CURATOR_A, displayName: "Куратор Один" },
      { membershipId: CURATOR_B, displayName: "Куратор Два" },
    ],
  },
};

/**
 * Предсказуемые UUID для `randomUUID()` страницы: сервер и браузер при
 * гидратации получают одну и ту же последовательность и одинаковую разметку.
 */
function syntheticUuids() {
  let next = 0;
  return () => `99999999-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`;
}

// Первый неразобранный лид есть и среди лидов доски (так его видит админ), второй доска прочитать не может (так — менеджер).
const UNSORTED = {
  total: 2,
  rows: [
    { leadId: leadId(3), name: "Нургуль Чатова", conversationId: "99999999-5555-4555-8555-000000000001", lastText: "Здравствуйте, сколько стоит Малайзия?", lastAt: ago(0) },
    { leadId: leadId(901), name: "Без карточки у менеджера", conversationId: "99999999-5555-4555-8555-000000000002", lastText: null, lastAt: ago(1) },
  ],
};
// База отдаёт не больше 200 строк, а в `total` считает все. «capped»: второй чат не в строках, но его лид виден среди лидов.
// «beyond»: непоказанного чата среди лидов нет (сотруднику он не виден).
const UNSORTED_CAPPED = { total: 2, rows: [UNSORTED.rows[1]] };
const UNSORTED_BEYOND = { total: 3, rows: UNSORTED.rows };
const setPhotos = (on) => { state.photos = on; };
const setUnsorted = (on) => { state.unsorted = on === "capped" ? UNSORTED_CAPPED : on === "beyond" ? UNSORTED_BEYOND : on ? UNSORTED : null; };

module.exports = { ACTOR, ACTORS, STUBS, leadId, caseId, selectSalesRows, setActor, setPhotos, setSaveSucceeds, setUnsorted, syntheticUuids };
