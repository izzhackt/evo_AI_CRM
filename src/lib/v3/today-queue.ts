/**
 * «Сегодня» (Э3 плана редизайна, 26.09.2026) — одна очередь того, что пора
 * сделать, из существующих чтений: мои задачи, мои студенты (241/242), мои
 * лиды и заявки без ответственного (чтение доски продаж), переписки, ждущие
 * ответа («Сообщения»), и все чаты WhatsApp и Instagram, где клиент ждёт ответа
 * (486, владелец 28.12.2026: «всее должны быть там»). Группа сроков вузов (27.09, #1083) из «Сегодня»
 * убрана решением владельца 28.09 (PLAN_CHANGES «Э8: ответы владельца на
 * открытые вопросы»): сроки подачи остаются только в «Университетах».
 *
 * Чистая логика без React и без запросов: строки источников, группы по
 * срочности, слияние, числа групп и пустое состояние. По этим функциям рисует
 * страница и проверяет unit-тест.
 *
 * Правило чисел одно: число у группы есть, только когда каждое чтение,
 * от которого зависят её строки, прочитано целиком и его строки можно считать
 * (`TODAY_UNCOUNTED`). Зависят — чтения, которые пишут в группу, и чтения со
 * слитыми строками, которые могли бы забрать строку из неё в более срочную
 * группу (`todayBandsDependingOn`). Неполное чтение и ошибка называются
 * словами, а не превращаются в ноль.
 */
import type { PipelineLead } from "../../components/staff/Pipeline.tsx";
import { dayDelta, shiftDay } from "../../components/staff/calendar/types.ts";
import { dueBandLabel, dueBucket, formatQueueDay, queueDayWithWeekday, queueDue } from "../../components/staff/queue/due-bucket.ts";
import { queueHref } from "../../components/staff/queue/queue-url.ts";
import type { PlatformAdmissionsTaskQueueRow } from "../platform-admissions-task-contract.ts";
import type { CaseChatThreadRow } from "../platform-case-chat-contract.ts";
import type { StaffTask } from "../platform-staff-task-contract.ts";
import type { StudentCaseQueueRow } from "../platform-student-case-queue-contract.ts";
import { isLeadSource, requestLeadTab } from "../requests-queue-contract.ts";
import { dayInOrganizationTimezone, platformTaskDeadlineSortTime, projectPlatformTaskDeadline } from "../platform-task-deadline.ts";
import { queueTaskFromCase, queueTaskFromStaff, taskIsOpen, type QueueTask } from "./task-queue.ts";
import { caseStageTitle, salesStageTitle } from "./stages.ts";
import { isCallbackTaskTitle } from "./telephony-dial.ts";
import type { WaitingChat } from "./today-inbox.ts";
import { leadDisplayName, source as sourceWord } from "./wording.ts";

/**
 * Группы очереди в порядке показа: от срочного к ближайшему. «Звонки» — своя группа (слова владельца 27.12.2026: «ждут вас, звонки, без
 * следующего шага»): кому перезвонить сегодня и кому не перезвонили, и звонки с незнакомых номеров, которые никто не взял. В «Просрочено»,
 * «Сегодня» и «Ждут вас» они не повторяются: каждая строка стоит в одной группе, и сумма групп — это все строки.
 */
export const TODAY_BANDS = ["overdue", "today", "calls", "waiting", "no_step", "upcoming"] as const;
export type TodayBand = (typeof TODAY_BANDS)[number];

/**
 * Источники. У «Студентов» два чтения 241/242: вид «Мои» (`students`) и вид
 * «Требуют действия» (`handoffs` — ждёт принятия и нужен куратор); у каждого
 * своя полнота, поэтому это два источника.
 */
export const TODAY_SOURCES = ["tasks", "students", "handoffs", "leads", "requests", "chats", "inbox"] as const;
export type TodaySource = (typeof TODAY_SOURCES)[number];

/** «Ближайшие 14 дней»: срок после сегодняшнего дня и не дальше этого числа дней. */
export const TODAY_HORIZON_DAYS = 14;

/**
 * Сколько строк группы видно сразу: остальные — за «Показать ещё N». Группа не
 * длиннее окна плюс `TODAY_WINDOW_SLACK` показывается целиком («Показать ещё 1»
 * ради одной строки — лишняя кнопка). Окно же решает, у каких
 * задач-перезвонов сервер читает клиента (`telephony-task-leads-source`): имя
 * стоит у каждой видимой строки, а не у первых по порядку.
 */
export const TODAY_WINDOW = 10;
export const TODAY_WINDOW_SLACK = 2;

/** Сколько строк группы из `total` видно сейчас: всё — при раскрытии или у короткой группы. */
export function todayVisibleCount(total: number, expanded: boolean): number {
  return expanded || total <= TODAY_WINDOW + TODAY_WINDOW_SLACK ? total : TODAY_WINDOW;
}

/** В какие группы пишет каждый источник: по ним решается, есть ли у группы число. */
export const TODAY_SOURCE_BANDS: Readonly<Record<TodaySource, readonly TodayBand[]>> = {
  tasks: ["overdue", "today", "calls", "upcoming"],
  // «Ждут вас» у студентов — документы на проверке куратора (`todayDocumentItem`); срочное несут задачи (миграция 450).
  students: ["waiting", "no_step"],
  handoffs: ["waiting"],
  // «Просрочено» — только у задач: шаг лида с прошедшим сроком стоит в «Сегодня».
  leads: ["today", "no_step", "upcoming"],
  requests: ["calls", "waiting"],
  chats: ["waiting"],
  inbox: ["waiting"],
};

/**
 * Источники с общим ключом строки: их строки об одном деле или лиде
 * сливаются в одну (`mergeItems`). Дело — из «Моих» и «Требуют действия»
 * (`student:`), лид — из «Моих лидов» и «Без ответственного» (`lead:`). У
 * остальных источников ключи свои; слияние чужих ключей — ошибка сборки.
 */
export const TODAY_MERGED_SOURCES: Readonly<Record<TodaySource, readonly TodaySource[]>> = {
  tasks: [],
  students: ["handoffs"],
  handoffs: ["students"],
  leads: ["requests"],
  requests: ["leads"],
  chats: [],
  inbox: [],
};

const BAND_RANK: Readonly<Record<TodayBand, number>> = Object.fromEntries(TODAY_BANDS.map((band, index) => [band, index])) as Record<TodayBand, number>;

/**
 * Группы, чьё число зависит от полноты источника. Свои группы — его строки
 * могли не прочитаться. И группы источников со слитыми строками, которые
 * менее срочны, чем какая-то группа этого источника: слияние оставляет строку
 * в самой срочной группе, поэтому непрочитанная строка забрала бы строку
 * соседа из такой группы вверх (дело без шага, ждущее принятия, — в «Ждут
 * ответа», а не в «Без следующего шага»). Вниз слияние строку не отдаёт.
 */
export function todayBandsDependingOn(source: TodaySource): readonly TodayBand[] {
  const own = TODAY_SOURCE_BANDS[source];
  const top = Math.min(...own.map((band) => BAND_RANK[band]));
  const pulled = TODAY_MERGED_SOURCES[source].flatMap((other) => TODAY_SOURCE_BANDS[other].filter((band) => BAND_RANK[band] > top));
  return TODAY_BANDS.filter((band) => own.includes(band) || pulled.includes(band));
}

/** Группы без числа: прочитано не целиком или не прочиталось то, от чего они зависят. */
export function todayBlindBands(reads: readonly TodaySourceRead[]): ReadonlySet<TodayBand> {
  return new Set(reads.filter((read) => read.state === "error" || read.state === "partial").flatMap((read) => todayBandsDependingOn(read.source)));
}

export type TodayWho = Readonly<{ name: string; href: string }>;

/** Тихая ссылка страницы: главное действие пустого дня. */
export type TodayLink = Readonly<{
  label: string;
  href: string;
}>;
export type TodayDue = Readonly<{ dueOn: string | null; dueAt: string | null }>;

export type TodayItem = Readonly<{
  /** Один ключ на строку; у задачи — ключ строки «Задач» (`staff:<id>`, `case:<id>`). */
  key: string;
  source: TodaySource;
  band: TodayBand;
  /** Что сделать; у переписки — кто ждёт (имя студента). */
  title: string;
  /** Кто: студент или лид; null — рабочая задача без человека или переписка (имя уже в заголовке). */
  who: TodayWho | null;
  /** Почему строка здесь — слово причины. */
  reason: string;
  /** «Что сделать» рядом с именем человека (27.12.2026); null — всё сказано названием. */
  note: string | null;
  /** На каком этапе клиент: слово колонки доски. У задачи и переписки его находит страница среди прочитанных лидов и дел (`todayStages`). */
  stage?: string | null;
  /** «Без следующего шага»: сколько дней лид стоит на своём этапе; у дела студента чтение этого не даёт. */
  stageDays?: number | null;
  /** Срок (правило дня Бишкека); null — у причины нет срока. */
  due: TodayDue | null;
  /** С какого момента ждёт (переписка); null — неизвестно. */
  since: string | null;
  /**
   * Сколько дней ждёт без даты: новая заявка — дни на этапе «Новый» доски
   * (`stageAgeDays`, день Бишкека). Только слово («ждёт 3 дн»), дата не
   * выводится; null — неизвестно.
   */
  waitingDays: number | null;
  /** Существующая панель или страница записи. */
  openHref: string;
  /**
   * Явное «Назначить» ответственного — только тем, кто назначает: заявка без ответственного (`lead.sales.owner.assign`) открывает
   * карточку лида с полем «Ответственный», дело без куратора (`case.curator.assign`) — «Нужен куратор». У остальных строк его нет.
   */
  assignHref?: string;
  /** Особый вид строки; сейчас один — документы на проверке (знак «file-check»). */
  kind?: "documents";
  /** Чей отдел у чата (`inbox`): у остальных строк раздел решают источник и задача. */
  section?: "sales" | "admissions";
  /** Лид или дело, по которым страница находит этап строки, если сама строка его не знает (`inbox`). */
  stageRef?: string;
  /** Ничей чат: что стоит в колонке «Сотрудник» вместо имени списка. */
  ownerless?: string;
  /** Задача рисуется настоящей строкой «Задач» (круг завершения, «Отменить»); иначе null. */
  task: QueueTask | null;
}>;

/**
 * `denied` — сервер отказал в чтении этой роли; `preview` — просмотр роли,
 * которому проекция не отдаёт записи. Такой источник не её: чисел он не гасит.
 */
export type TodaySourceFailure = Readonly<{ source: TodaySource; state: "error" | "denied" | "preview" }>;

export type TodaySourceRead =
  /** `all` — где смотреть всё, если прочитано шире своего (отдел); иначе ссылка источника из `SOURCE_COPY`. */
  | Readonly<{ source: TodaySource; state: "complete" | "partial"; items: readonly TodayItem[]; all?: TodayLink }>
  | TodaySourceFailure;

export type TodayBandView = Readonly<{
  band: TodayBand;
  label: string;
  /** Число строк — только когда все чтения, от которых зависит группа (`todayBandsDependingOn`), полные и считаемые; иначе null. */
  count: number | null;
  danger: boolean;
  /**
   * Почему у группы нет числа, хотя чтения полные (см. `TODAY_UNCOUNTED`), или
   * что полное чтение пусто (`TODAY_EMPTY_BANDS`); иначе null.
   */
  note: string | null;
  items: readonly TodayItem[];
}>;

export type TodayNotice = Readonly<{
  source: TodaySource;
  kind: "error" | "partial" | "denied" | "preview";
  text: string;
  link: Readonly<{ label: string; href: string }> | null;
}>;

/**
 * Группы, которые видны и пустыми, когда их единственный источник прочитан
 * целиком: пустой ответ — тоже ответ на вопрос этой группы. Сейчас без
 * записей: у единственной группы этого вида — сроков вузов — источник убран
 * решением владельца 28.09.
 */
export const TODAY_EMPTY_BANDS: Readonly<Partial<Record<TodayBand, Readonly<{ source: TodaySource; note: string }>>>> = {};

export type TodayQueue = Readonly<{
  today: string;
  /**
   * Непустые группы в порядке `TODAY_BANDS` и пустые из `TODAY_EMPTY_BANDS`,
   * когда рядом есть другие группы. Если пустая группа была бы единственной
   * при пустом дне, её слова — в `emptyNote`, а группы нет.
   */
  bands: readonly TodayBandView[];
  /**
   * Слова пустой группы полного чтения, которые встают в пустоту дня (под
   * «На сегодня всё»), а не отдельной группой ниже; null — не нужно.
   */
  emptyNote: string | null;
  notices: readonly TodayNotice[];
  /** Хотя бы один источник относится к этой роли. */
  applicable: boolean;
  /** Все источники роли прочитаны целиком. */
  complete: boolean;
  /** В группах действия («Просрочено» — «Без следующего шага») строк нет. */
  actionEmpty: boolean;
  /** Ближайший срок из «Ближайших 14 дней»: «чт» и «02.10»; null — сроков нет. */
  nearest: Readonly<{ day: string; weekday: string; date: string }> | null;
}>;

/**
 * Вся очередь без групп и строк: предупреждения источников, пустой день, «ближайший срок». Строки уходят в браузер один раз —
 * в разделах (`today-team.ts`, `TodayList.rows`): те же строки во второй раз, в «общей» очереди, клиенту не нужны (он берёт из неё только
 * эти поля), а раньше удваивали данные страницы.
 */
export type TodayQueueSummary = Omit<TodayQueue, "bands">;

export function todayQueueSummary(queue: TodayQueue): TodayQueueSummary {
  return Object.freeze({
    today: queue.today, emptyNote: queue.emptyNote, notices: queue.notices, applicable: queue.applicable,
    complete: queue.complete, actionEmpty: queue.actionEmpty, nearest: queue.nearest,
  });
}

const TODAY_PATH = "/main";
/** «Заявки» (Э3): очередь разбора, по умолчанию «Ждут разбора». С 28.12.2026 раздел открыт только администратору. */
const TODAY_REQUESTS_PATH = "/requests";

/**
 * Источники, чьи строки есть, а число — нет, даже при полном чтении. Сейчас таких нет. Переписки были здесь до 25.11:
 * разбор 26.09 нашёл, что ответ сотрудника не снимал «Нужен ответ» (191). С миграции 245 ответ сотрудника
 * переводит тред в «Ждём студента» (`platform.case_chat_command`, post), и число группы снова честное.
 */
export const TODAY_UNCOUNTED: Readonly<Partial<Record<TodaySource, string>>> = {};

/** Слова источника в уведомлениях: ошибка, неполное чтение и где смотреть всё (null — такого списка нет). */
type SourceCopy = Readonly<{ error: string; partial: string; denied: string; preview: string; all: Readonly<{ label: string; href: string }> | null }>;

const SOURCE_COPY: Readonly<Record<TodaySource, SourceCopy>> = {
  tasks: {
    error: "Задачи не загрузились.",
    partial: "Показаны не все задачи — числа скрыты.",
    denied: "Задачи недоступны вашей роли.",
    preview: "При просмотре роли задачи не показываются.",
    all: { label: "Все задачи", href: "/tasks" },
  },
  students: {
    error: "Студенты не загрузились.",
    partial: "Показаны не все студенты — числа скрыты.",
    denied: "Очередь студентов недоступна вашей роли.",
    preview: "При просмотре роли студенты не показываются.",
    all: { label: "Мои студенты", href: "/profile?view=mine" },
  },
  handoffs: {
    error: "Дела, ждущие принятия, не загрузились.",
    partial: "Показаны не все дела — числа скрыты.",
    denied: "Очередь студентов недоступна вашей роли.",
    preview: "При просмотре роли дела не показываются.",
    all: { label: "Требуют действия", href: "/profile?view=needs_action" },
  },
  leads: {
    error: "Лиды не загрузились.",
    partial: "Показаны не все лиды — числа скрыты.",
    denied: "Лиды недоступны вашей роли.",
    preview: "При просмотре роли лиды и заявки не показываются.",
    all: { label: "Мои лиды", href: "/pipeline?assignment=mine" },
  },
  requests: {
    error: "Заявки без ответственного не загрузились.",
    partial: "Показаны не все заявки — числа скрыты.",
    denied: "Заявки недоступны вашей роли.",
    preview: "При просмотре роли заявки не показываются.",
    // Раздел «Заявки» есть не у всех: администратору его ссылку подставляет чтение (`today-source.ts`).
    all: { label: "Без ответственного", href: "/pipeline?assignment=unassigned" },
  },
  chats: {
    error: "Сообщения не загрузились.",
    partial: "Показаны не все переписки — числа скрыты.",
    denied: "Сообщения недоступны вашей роли.",
    preview: "При просмотре роли переписки не показываются.",
    all: { label: "Нужен ответ", href: "/messages?queue=needs_reply" },
  },
  inbox: {
    error: "Чаты без ответа не загрузились.",
    partial: "Показаны не все чаты без ответа — числа скрыты.",
    denied: "Чаты без ответа недоступны вашей роли.",
    preview: "При просмотре роли чаты без ответа не показываются.",
    all: { label: "Неотвеченные", href: "/inbox?sort=unanswered" },
  },
};

const SOURCE_ORDER: Readonly<Record<TodaySource, number>> = Object.fromEntries(TODAY_SOURCES.map((source, index) => [source, index])) as Record<TodaySource, number>;

function horizonDay(today: string): string {
  return shiftDay(today, TODAY_HORIZON_DAYS);
}

function studentHref(studentCaseId: string): string {
  return queueHref("/profile", { case: studentCaseId, tab: "overview" });
}

// --- Источники -----------------------------------------------------------

/**
 * Мои открытые задачи: рабочие (чтение уже только «Мои») и по студентам,
 * назначенные мне. «Просрочено», «Сегодня» и «Ближайшие 14 дней» — по
 * общему правилу дня Бишкека (`dueBucket`); задачи без срока и дальше
 * горизонта — в «Задачах», не здесь. Повтор задачи в чтении — данные не
 * сходятся: источник отказывает целиком, как «Задачи».
 */
export function todayTaskItems(input: Readonly<{
  staff: readonly StaffTask[];
  cases: readonly PlatformAdmissionsTaskQueueRow[];
  actorMembershipId: string;
  now: Date;
}>): readonly TodayItem[] {
  const today = dayInOrganizationTimezone(input.now);
  const horizon = horizonDay(today);
  const seen = new Set<string>();
  const items: TodayItem[] = [];
  for (const task of [...input.staff.map(queueTaskFromStaff), ...input.cases.map(queueTaskFromCase)]) {
    if (seen.has(task.key)) throw new Error("Today queue received a duplicate task.");
    seen.add(task.key);
    if (!taskIsOpen(task.status) || task.assigneeMembershipId !== input.actorMembershipId) continue;
    const bucket = dueBucket(task, input.now, true);
    const day = projectPlatformTaskDeadline(task.dueOn, task.dueAt, input.now).day;
    const band: TodayBand | null = bucket === "none" || day === null || (bucket !== "overdue" && bucket !== "today" && day > horizon) ? null
      : bucket !== "overdue" && bucket !== "today" ? "upcoming"
      : task.kind === "staff" && isCallbackTaskTitle(task.title) ? "calls"
      : bucket;
    if (band === null) continue;
    items.push(Object.freeze({
      key: task.key,
      source: "tasks",
      band,
      title: task.title,
      who: task.kind === "case" && task.studentCaseId && task.studentDisplayName
        ? { name: task.studentDisplayName, href: studentHref(task.studentCaseId) } : null,
      reason: task.kind === "case" ? "задача по студенту" : "рабочая задача",
      note: task.kind === "case" && task.studentCaseId && task.studentDisplayName ? task.title : null,
      due: { dueOn: task.dueOn, dueAt: task.dueAt },
      since: null,
      waitingDays: null,
      openHref: task.kind === "staff"
        ? queueHref("/tasks", {}, { task: task.id })
        : queueHref("/tasks", {}, { task: task.id, kind: "case", case: task.studentCaseId }),
      task,
    }));
  }
  return Object.freeze(items);
}

/** Дело смотрящего (`null`: своё отмечает сервер, `isMine`) или названного куратора — для его руководителя. */
function curatedBy(row: StudentCaseQueueRow, curator: string | null): boolean {
  return curator === null ? row.isMine : row.currentCuratorMembershipId === curator;
}

/**
 * Мои дела (вид «Мои» чтения 241) или дела названного куратора (`curator`). С 16.12.2026 «просрочено» живёт только на задаче: следующий шаг дела — это задача
 * (миграция 450) и приходит строкой задачи, дедлайны заявок и виз превращает в задачи сторож сроков. Здесь остаётся
 * то, чего задачей быть не может: «шаг не задан» и документы на проверке. Одна строка на дело.
 */
export function todayStudentItems(rows: readonly StudentCaseQueueRow[], _today: string, curator: string | null = null): readonly TodayItem[] {
  const items: TodayItem[] = [];
  for (const row of rows) {
    if (row.state !== "active" || !curatedBy(row, curator)) continue;
    const documents = todayDocumentItem(row);
    if (documents) items.push(documents);
    if (row.dueBand !== "no_step") continue;
    items.push(Object.freeze({
      key: `student:${row.studentCaseId}`,
      source: "students",
      band: "no_step" as const,
      title: "Задать следующий шаг",
      who: { name: row.studentDisplayName, href: studentHref(row.studentCaseId) },
      reason: "шаг не задан",
      note: "Назначить шаг",
      stage: caseStageTitle(row),
      due: null,
      since: null,
      waitingDays: null,
      openHref: queueHref("/profile", curator === null ? { view: "mine", open: row.studentCaseId } : { view: "active", curator, open: row.studentCaseId }),
      task: null,
    }));
  }
  return Object.freeze(items);
}

/** «1 документ», «2 документа», «5 документов». */
function documentsWord(count: number): string {
  const tail = count % 100;
  const last = count % 10;
  const word = tail >= 11 && tail <= 14 ? "документов" : last === 1 ? "документ" : last >= 2 && last <= 4 ? "документа" : "документов";
  return `${count} ${word}`;
}

/**
 * Документы моего студента на проверке: пункты чек-листа в статусе «отправлено» (`documents.submitted` чтения 241/252
 * — число из базы, нет чтения документов — нет строки). Одна строка на студента с числом; ссылка ведёт на вкладку
 * «Документы» его дела. Ждут давно — первыми: срок ожидания — загрузка самого старого из ожидающих (`oldestSubmittedAt`).
 */
function todayDocumentItem(row: StudentCaseQueueRow): TodayItem | null {
  const submitted = row.documents?.submitted ?? 0;
  if (!Number.isSafeInteger(submitted) || submitted <= 0) return null;
  return Object.freeze({
    key: `docs:${row.studentCaseId}`,
    kind: "documents" as const,
    source: "students" as const,
    band: "waiting" as const,
    title: "Проверить документы",
    who: { name: row.studentDisplayName, href: studentHref(row.studentCaseId) },
    reason: `на проверке: ${documentsWord(submitted)}`,
    note: `Проверить: ${documentsWord(submitted)}`,
    stage: caseStageTitle(row),
    due: null,
    since: row.documents?.oldestSubmittedAt ?? null,
    waitingDays: null,
    openHref: queueHref("/profile", { case: row.studentCaseId, tab: "documents" }),
    task: null,
  });
}

/**
 * Вид «Требуют действия» (241/242): моё дело, ждущее принятия, и — только
 * тем, кто назначает кураторов (`coverage`), — дело без куратора. Чужие
 * просрочки этого вида — работа их кураторов, не «Сегодня» смотрящего.
 */
export function todayHandoffItems(rows: readonly StudentCaseQueueRow[], options: Readonly<{ coverage: boolean; curator?: string | null }>): readonly TodayItem[] {
  const items: TodayItem[] = [];
  for (const row of rows) {
    const who = { name: row.studentDisplayName, href: studentHref(row.studentCaseId) };
    const stage = caseStageTitle(row);
    if (row.attentionFlags.includes("awaiting_ack") && curatedBy(row, options.curator ?? null)) {
      items.push(Object.freeze({
        key: `student:${row.studentCaseId}`, source: "handoffs", band: "waiting", title: "Принять дело", who,
        reason: "ждёт принятия", note: "Принять дело", stage, due: null, since: null, waitingDays: null, task: null,
        openHref: queueHref("/profile", { view: "needs_action", curator: options.curator ?? null, open: row.studentCaseId }),
      }));
    } else if (row.attentionFlags.includes("needs_curator") && options.coverage) {
      const openHref = queueHref("/profile", { view: "needs_curator", open: row.studentCaseId });
      items.push(Object.freeze({
        key: `student:${row.studentCaseId}`, source: "handoffs", band: "waiting", title: "Назначить куратора", who,
        reason: "нужен куратор", note: "Дело без куратора", stage, due: null, since: null, waitingDays: null, task: null, openHref, assignHref: openHref,
      }));
    }
  }
  return Object.freeze(items);
}

/**
 * Мои лиды из чтения доски продаж: только рабочие этапы (переданный лид —
 * колонка «Переданы», его работа закончена). Срок следующего действия:
 * сегодня или уже прошёл — «Сегодня» («просроченной» бывает только задача,
 * решение владельца 16.12; у строки стоит сама дата), «Без действия» (срок не
 * назначен), позже — «Ближайшие 14 дней».
 */
export function todayLeadItems(leads: readonly PipelineLead[], today: string): readonly TodayItem[] {
  const horizon = horizonDay(today);
  const items: TodayItem[] = [];
  for (const lead of leads) {
    if (lead.stageKey === "handed_off") continue;
    const dueOn = lead.workflow.nextActionDueDate;
    const band: TodayBand | null = lead.due === "overdue" || lead.due === "today" ? "today"
      : lead.due === "none" ? "no_step"
      : dueOn !== null && dueOn <= horizon ? "upcoming" : null;
    if (band === null) continue;
    items.push(Object.freeze({
      key: `lead:${lead.id}`,
      source: "leads",
      band,
      title: lead.nextAction ?? "Назначить следующее действие",
      who: { name: leadDisplayName(lead.source, lead.name, lead.phone), href: queueHref("/profile", { id: lead.id }) },
      reason: lead.due === "today" ? "действие на сегодня"
        : band === "no_step" ? lead.nextAction ? "срок не назначен" : "действие не назначено"
        : "следующее действие",
      note: band !== "no_step" ? lead.nextAction : lead.nextAction ? `${lead.nextAction} · срока нет` : "Назначить шаг",
      stage: salesStageTitle(lead.stageKey),
      ...(band === "no_step" ? { stageDays: lead.stageAgeDays } : {}),
      due: dueOn ? { dueOn, dueAt: null } : null,
      since: null,
      waitingDays: null,
      openHref: queueHref("/profile", { id: lead.id }),
      task: null,
    }));
  }
  return Object.freeze(items);
}

/**
 * Заявки без ответственного — чтение доски продаж `assignment=unassigned`.
 * Только рабочие этапы. Сколько ждёт — только у новой заявки: дни на этапе
 * «Новый» и есть дни с прихода. У лида дальше по воронке дни этапа — не время
 * без ответственного, поэтому слова срока у него нет.
 *
 * Куда ведёт строка: в карточку лида, где выбирают ответственного (боковой панели доски с 28.12.2026 нет). У администратора
 * (`requestsPage`: раздел «Заявки» с 28.12.2026 открыт только ему) заявка с сайта, из WhatsApp, Instagram и на урок китайского открывает
 * «Заявки» (Э3, 27.09): вкладку своего источника в «Ждут разбора» с панелью этого лида (`open=lead:<id>`), где его берут себе; лид не на
 * первой странице — открыт список без панели. Звонок с неизвестного номера (`phone_call`) так же открывает вкладку «Звонки» — когда вкладка
 * заведомо читается (`callsTab`, T9: этому сотруднику открыт набор). Лид из других источников в «Заявки» не входит.
 *
 * Клиент написал и ждёт ответа (`chatSince` — по id лида, из тех же чатов, что в «Сообщениях»): его чат второй строкой не идёт, поэтому
 * ожидание заявка берёт оттуда и называет тот же срок — «ждёт 4 ч», а не «ждёт 1 дн» наутро (проверка CRM 30.12.2026, №54). Звонков это
 * не касается: их чат остаётся своей строкой.
 */
export function todayRequestItems(
  leads: readonly PipelineLead[],
  options: Readonly<{ requestsPage?: boolean; callsTab?: boolean; assign?: boolean; chatSince?: ReadonlyMap<string, string> }> = {},
): readonly TodayItem[] {
  const items: TodayItem[] = [];
  for (const lead of leads) {
    if (lead.stageKey === "handed_off" || lead.workflow.currentOwnerMembershipId !== null) continue;
    // Лид, которого завёл звонок с неизвестного номера, называется так же, как в «Заявках»: «Номер +996 …», а не «Звонок +996 …» —
    // слово «звонок» уже стоит в причине как источник, и вторым именем его строка не повторяет.
    const name = leadDisplayName(lead.source, lead.name, lead.phone);
    const from = sourceWord(lead.source);
    items.push(Object.freeze({
      key: `lead:${lead.id}`,
      source: "requests",
      band: lead.source === "phone_call" ? "calls" : "waiting",
      title: lead.stageKey === "new" ? "Новая заявка" : "Лид без ответственного",
      who: { name, href: queueHref("/profile", { id: lead.id }) },
      reason: from ? `нет ответственного · ${from}` : "нет ответственного",
      note: [lead.stageKey === "new" ? "Новая заявка" : "Лид без ответственного", from].filter(Boolean).join(" · "),
      // Первый этап доски называется «Лид распределён»: о заявке, которую никому не дали, это неправда.
      stage: lead.stageKey === "new" ? null : salesStageTitle(lead.stageKey),
      due: null,
      since: lead.source === "phone_call" ? null : options.chatSince?.get(lead.id) ?? null,
      waitingDays: lead.stageKey === "new" ? lead.stageAgeDays : null,
      openHref: options.requestsPage === true && isLeadSource(lead.source) && (lead.source !== "phone_call" || options.callsTab === true)
        ? queueHref(TODAY_REQUESTS_PATH, { source: requestLeadTab(lead.source) as string, open: `lead:${lead.id}` })
        : queueHref("/profile", { id: lead.id }),
      ...(options.assign ? { assignHref: queueHref("/profile", { id: lead.id }) } : {}),
      task: null,
    }));
  }
  return Object.freeze(items);
}

/**
 * Переписки «Нужен ответ» — то же определение, что у вкладки «Сообщений»:
 * состояние треда из чтения, без своих догадок по автору последнего
 * сообщения.
 */
export function todayChatItems(rows: readonly CaseChatThreadRow[]): readonly TodayItem[] {
  return Object.freeze(rows.filter((row) => row.awaitState === "needs_reply").map((row) => Object.freeze({
    key: `chat:${row.studentCaseId}`,
    source: "chats" as const,
    band: "waiting" as const,
    // Кто ждёт — заголовок (чек-лист 23.11): «Ответить в переписке» у каждой строки ничего не различал, а имя
    // стояло последним и обрезалось. Под ним — «Переписка» и с какого дня ждёт; «нужен ответ» повторял группу.
    title: row.studentDisplayName,
    who: null,
    reason: "Переписка",
    note: "Ответить в переписке",
    due: null,
    since: row.lastMessageAt,
    waitingDays: null,
    openHref: queueHref("/messages", { case: row.studentCaseId, queue: "needs_reply" }),
    task: null,
  })));
}

const CHANNEL_WORDS: Readonly<Record<WaitingChat["channel"], string>> = { whatsapp: "WhatsApp", instagram: "Instagram" };

/**
 * Чаты, где клиент ждёт ответа (486): все, без ограничения по давности. В названии — имя из «Сообщений», а без него тема чата
 * (маска). Ничей чат называет это в колонке «Сотрудник», а у нового обращения, которое никто не взял, — и в «Что сделать»;
 * «Назначить» есть у него у тех, кто назначает.
 */
export function todayInboxItems(chats: readonly WaitingChat[], options: Readonly<{ assign?: boolean }> = {}): readonly TodayItem[] {
  return Object.freeze(chats.map((chat) => {
    const nobody = chat.ownerMembershipId === null;
    const unclaimed = nobody && chat.section === "sales" && chat.leadId !== null;
    const channel = CHANNEL_WORDS[chat.channel];
    const stageRef = chat.studentCaseId ?? chat.leadId;
    return Object.freeze({
      key: `wa:${chat.conversationId}`,
      source: "inbox" as const,
      band: "waiting" as const,
      title: chat.name ?? chat.subject,
      who: null,
      reason: channel,
      note: unclaimed ? `Никто не взял · ответить в ${channel}` : `Ответить в ${channel}`,
      section: chat.section,
      ...(stageRef ? { stageRef } : {}),
      ...(nobody ? { ownerless: chat.section === "sales" ? "Без ответственного" : "Без куратора" } : {}),
      due: null,
      since: chat.waitingSince,
      waitingDays: null,
      openHref: queueHref("/inbox", { conversation: chat.conversationId }),
      ...(options.assign && unclaimed ? { assignHref: queueHref("/profile", { id: chat.leadId }) } : {}),
      task: null,
    });
  }));
}

// --- Очередь -------------------------------------------------------------

function dueSortTime(item: TodayItem): number {
  return item.due ? platformTaskDeadlineSortTime(item.due.dueOn, item.due.dueAt) : Number.POSITIVE_INFINITY;
}

/**
 * С какого момента ждёт: момент последнего сообщения или начало дня Бишкека,
 * с которого заявка на этапе «Новый». Неизвестно — в конце.
 */
function waitSortTime(item: TodayItem, today: string): number {
  if (item.since) {
    const time = Date.parse(item.since);
    return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
  }
  if (item.waitingDays !== null) return platformTaskDeadlineSortTime(shiftDay(today, -item.waitingDays), null);
  return Number.POSITIVE_INFINITY;
}

/** Чаты — свежие первыми: их сотни, и написавшего сегодня не должны закрывать молчащие с осени. Без момента — в конце. */
function inboxSortTime(item: TodayItem, today: string): number {
  const time = waitSortTime(item, today);
  return Number.isFinite(time) ? -time : time;
}

/** Когда строка «Без следующего шага» встала: дольше всех стоящие на этапе — первыми, неизвестное — в конце. */
function stageSortTime(item: TodayItem): number {
  return item.stageDays == null ? Number.POSITIVE_INFINITY : -item.stageDays;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** «Звонки»: сперва сегодняшние по времени, потом пропущенные от свежих к давним (свежему ещё не поздно перезвонить); без дня — в конце. */
function callSortTime(item: TodayItem, today: string): number {
  const time = item.due ? dueSortTime(item) : waitSortTime(item, today);
  const start = platformTaskDeadlineSortTime(today, null);
  return time < start ? start + DAY_MS + (start - time) : time;
}

/** Момент строки для порядка. Помнится: при сортировке строку сравнивают много раз, а у руководителя их больше тысячи. */
const SORT_TIMES = new WeakMap<TodayItem, Readonly<{ today: string; time: number }>>();

function sortTime(item: TodayItem, today: string): number {
  const known = SORT_TIMES.get(item);
  if (known?.today === today) return known.time;
  const time = item.source === "inbox" ? inboxSortTime(item, today)
    : item.band === "waiting" ? waitSortTime(item, today)
    : item.band === "calls" ? callSortTime(item, today)
    : item.band === "no_step" ? stageSortTime(item)
      : dueSortTime(item);
  SORT_TIMES.set(item, { today, time });
  return time;
}

/**
 * Порядок строк: группы от срочной к ближайшей, внутри группы — по сроку, у ждущих — дольше всех ждущие первыми, у «Без следующего
 * шага» — дольше всех стоящие на этапе, у звонков — самые свежие; без момента — в конце. Затем по источнику и названию. Чаты стоят
 * после остальных ждущих и идут от свежих к давним.
 */
export function compareTodayItems(left: TodayItem, right: TodayItem, today: string): number {
  if (left.band !== right.band) return BAND_RANK[left.band] - BAND_RANK[right.band];
  if ((left.source === "inbox") !== (right.source === "inbox")) return left.source === "inbox" ? 1 : -1;
  const a = sortTime(left, today);
  const b = sortTime(right, today);
  if (a !== b) return a < b ? -1 : 1;
  if (left.source !== right.source) return SOURCE_ORDER[left.source] - SOURCE_ORDER[right.source];
  const title = left.title.localeCompare(right.title, "ru");
  if (title !== 0) return title;
  return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
}

/**
 * Одно дело из двух чтений (шаг из «Моих» и «ждёт принятия» из «Требуют
 * действия») — одна строка в самой срочной группе, причины через «·».
 * Сливаются только источники из `TODAY_MERGED_SOURCES`: от этого списка
 * зависят числа групп, поэтому незаявленное слияние — ошибка, а не тихо
 * неверное число.
 */
function mergeItems(items: readonly TodayItem[]): readonly TodayItem[] {
  const byKey = new Map<string, TodayItem>();
  for (const item of items) {
    const current = byKey.get(item.key);
    if (!current) {
      byKey.set(item.key, item);
      continue;
    }
    if (current.source !== item.source && !TODAY_MERGED_SOURCES[current.source].includes(item.source)) {
      throw new Error("Today queue merged rows of sources that do not share keys.");
    }
    const [kept, other] = BAND_RANK[item.band] < BAND_RANK[current.band] ? [item, current] : [current, item];
    const reasons = [...new Set([...kept.reason.split(" · "), ...other.reason.split(" · ")])];
    byKey.set(item.key, Object.freeze({ ...kept, reason: reasons.join(" · ") }));
  }
  return [...byKey.values()];
}

export function todayBandLabel(band: TodayBand, today: string): string {
  switch (band) {
    case "overdue": return dueBandLabel("overdue", today);
    case "today": return dueBandLabel("today", today);
    case "calls": return "Звонки";
    case "waiting": return "Ждут вас";
    case "no_step": return "Без следующего шага";
    case "upcoming": return `Ближайшие ${TODAY_HORIZON_DAYS} дней`;
  }
}

function noticeFor(read: TodaySourceRead): TodayNotice | null {
  const copy = SOURCE_COPY[read.source];
  if (read.state === "error") return { source: read.source, kind: "error", text: copy.error, link: { label: "Повторить", href: TODAY_PATH } };
  if (read.state === "partial") return { source: read.source, kind: "partial", text: copy.partial, link: read.all ?? copy.all };
  if (read.state === "denied") return { source: read.source, kind: "denied", text: copy.denied, link: null };
  // Лиды и заявки — одно чтение доски: при просмотре роли о них одна строка.
  if (read.state === "preview") return read.source === "requests" ? null : { source: read.source, kind: "preview", text: copy.preview, link: null };
  return null;
}

/**
 * Слияние чтений в одну очередь. `reads` — только источники этой роли; у
 * источника, который к роли не относится, записи нет. Отказ сервера
 * (`denied`) и просмотр роли (`preview`) числа не гасят: этих записей роль
 * и не видит.
 */
export function buildTodayQueue(reads: readonly TodaySourceRead[], now: Date): TodayQueue {
  const today = dayInOrganizationTimezone(now);
  const sources = new Set(reads.map((read) => read.source));
  if (sources.size !== reads.length) throw new Error("Today queue received a source twice.");
  const items = mergeItems(reads.flatMap((read) => read.state === "complete" || read.state === "partial" ? read.items : []));
  const blind = todayBlindBands(reads);
  const bands: TodayBandView[] = [];
  for (const band of TODAY_BANDS) {
    const rows = items.filter((item) => item.band === band).sort((left, right) => compareTodayItems(left, right, today));
    // Пустая группа видна, только когда её источник относится к роли и прочитан целиком.
    const empty = TODAY_EMPTY_BANDS[band];
    if (rows.length === 0 && empty && reads.some((read) => read.source === empty.source && read.state === "complete")) {
      bands.push(Object.freeze({ band, label: todayBandLabel(band, today), count: null, danger: false, note: empty.note, items: Object.freeze([]) }));
      continue;
    }
    if (rows.length === 0) continue;
    const known = !blind.has(band);
    // Число, которое чтение даёт завышенным, не показывается и при полном чтении.
    const uncounted = [...new Set(rows.map((item) => TODAY_UNCOUNTED[item.source]).filter((note): note is string => Boolean(note)))];
    bands.push(Object.freeze({
      band,
      label: todayBandLabel(band, today),
      count: known && uncounted.length === 0 ? rows.length : null,
      danger: band === "overdue",
      // Неполное чтение уже названо над очередью; своя строка — только у полной группы без числа.
      note: known && uncounted.length ? uncounted.join(" ") : null,
      items: Object.freeze(rows),
    }));
  }
  const dueDay = (item: TodayItem) => item.due ? projectPlatformTaskDeadline(item.due.dueOn, item.due.dueAt, now).day : null;
  // «Ближайшие 14 дней» — горизонт, не работа дня; остальные непустые группы всегда работа дня.
  const actionEmpty = !items.some((item) => item.band !== "upcoming");
  // Пустая группа полного чтения — единственная при пустом дне: её слова встают в пустоту дня, а не отдельной группой.
  const lone = actionEmpty && bands.length === 1 && bands[0].items.length === 0 ? bands[0] : null;
  // Ближайший срок после сегодня — свой следующий шаг из «Ближайших 14 дней».
  const upcomingDays = items
    .filter((item) => item.band === "upcoming")
    .map(dueDay)
    .filter((day): day is string => day !== null && day > today)
    .sort();
  const nearestDay = upcomingDays[0] ?? null;
  return Object.freeze({
    today,
    bands: Object.freeze(lone ? [] : bands),
    emptyNote: lone?.note ?? null,
    notices: Object.freeze(reads.map(noticeFor).filter((notice): notice is TodayNotice => notice !== null)),
    applicable: reads.some((read) => read.state !== "denied" && read.state !== "preview"),
    complete: !reads.some((read) => read.state === "error" || read.state === "partial"),
    actionEmpty,
    nearest: nearestDay ? {
      day: nearestDay,
      weekday: queueDayWithWeekday(nearestDay, today).split(" ")[0],
      date: formatQueueDay(nearestDay, today),
    } : null,
  });
}

// --- Разделы по роли (06.11.2026) -----------------------------------------

/**
 * Разделы «Сегодня»: продажи, сопровождение студентов и рабочие задачи без отдела. Раздел строки решает она сама:
 * лиды, заявки и задачи-перезвоны телефонии — продажи; студенты, дела, переписки и задачи по студентам — сопровождение;
 * остальные рабочие задачи — `work`.
 */
export const TODAY_SECTIONS = ["sales", "admissions", "work"] as const;
export type TodaySection = (typeof TODAY_SECTIONS)[number];

export const TODAY_SECTION_TITLES: Readonly<Record<TodaySection, string>> = {
  sales: "Продажи",
  // Слово владельца (27.12.2026): отдел зарубежного образования.
  admissions: "ОЗО",
  work: "Рабочие задачи",
};

/** Какие источники могут писать в раздел: от них зависят его числа и предупреждения. */
const SECTION_SOURCES: Readonly<Record<TodaySection, readonly TodaySource[]>> = {
  sales: ["leads", "requests", "inbox", "tasks"],
  admissions: ["students", "handoffs", "chats", "inbox", "tasks"],
  work: ["tasks"],
};

/** Раздел строки без учёта роли смотрящего (задача — по своему виду и названию, чат — по тому, чей клиент). */
export function todaySectionOf(item: Pick<TodayItem, "source" | "task" | "section">): TodaySection {
  switch (item.source) {
    case "inbox":
      return item.section ?? "sales";
    case "leads":
    case "requests":
      return "sales";
    case "students":
    case "handoffs":
    case "chats":
      return "admissions";
    case "tasks":
      return item.task?.kind === "case" ? "admissions" : item.task && isCallbackTaskTitle(item.task.title) ? "sales" : "work";
  }
}

export type TodayRoleSections = Readonly<{ sales: boolean; admissions: boolean }>;

/**
 * Задача-перезвон телефонии — работа продаж. Куратору без продаж («только поступление») она «Сегодня» не нужна:
 * она остаётся в «Задачах», а не засоряет его день. Чат без ответа — только тому, чей это отдел: переписки продаж
 * читают и кураторы, но отвечать в них не их работа.
 */
export function todayShowsItem(item: Pick<TodayItem, "source" | "task" | "section">, role: TodayRoleSections): boolean {
  if (item.source === "inbox") return todaySectionOf(item) === "sales" ? role.sales : role.admissions;
  return !(role.admissions && !role.sales && todaySectionOf(item) === "sales" && item.source === "tasks");
}

/** Раздел с учётом роли: у человека одного отдела рабочие задачи стоят в его разделе, без третьего заголовка. */
function placeItem(item: Pick<TodayItem, "source" | "task" | "section">, role: TodayRoleSections): TodaySection {
  const section = todaySectionOf(item);
  if (section !== "work") return section;
  return role.sales && !role.admissions ? "sales" : role.admissions && !role.sales ? "admissions" : "work";
}

/** Чтения одного раздела: только его источники и только его строки; сбой источника остаётся сбоем. */
export function todaySectionReads(reads: readonly TodaySourceRead[], section: TodaySection, role: TodayRoleSections): readonly TodaySourceRead[] {
  return reads
    .filter((read) => SECTION_SOURCES[section].includes(read.source))
    .map((read): TodaySourceRead => read.state === "complete" || read.state === "partial"
      ? { ...read, items: read.items.filter((item) => todayShowsItem(item, role) && placeItem(item, role) === section) }
      : read);
}

/**
 * Своя очередь смотрящего одним списком: строки, которым место на его «Сегодня» (`todayShowsItem`). Деления на отделы у неё нет
 * (27.12.2026): отделы видит руководитель — по людям (`today-team.ts`).
 */
export function buildOwnTodayQueue(reads: readonly TodaySourceRead[], now: Date, role: TodayRoleSections): TodayQueue {
  return buildTodayQueue(reads.map((read): TodaySourceRead => read.state === "complete" || read.state === "partial"
    ? { ...read, items: read.items.filter((item) => todayShowsItem(item, role)) }
    : read), now);
}

// --- Слова строки и шапки ------------------------------------------------

export type TodayWhen = Readonly<{
  /** Значение для `<time dateTime>`; null — даты нет, только слово. */
  dateTime: string | null;
  /** «25.09» или «25.09 14:00» — по Бишкеку; null — даты нет, только слово. */
  text: string | null;
  /** «прошёл», «сегодня», «через 3 дн», «вчера», «2 дн назад», «ждёт 3 дн»; null — без слова. */
  word: string | null;
  overdue: boolean;
}>;

/**
 * Когда: срок строки (то же слово, что у «Задач»), у ждущей переписки —
 * день последнего сообщения и сколько дней прошло, у новой заявки — только
 * слово «ждёт N дн» («сегодня» — пришла сегодня): даты чтение не даёт.
 */
export function todayWhen(item: Pick<TodayItem, "due" | "since"> & Partial<Pick<TodayItem, "waitingDays">>, now: Date): TodayWhen | null {
  if (item.due) {
    const due = queueDue(item.due, now, true);
    return due ? Object.freeze({ dateTime: due.dateTime, text: due.text, word: due.word, overdue: due.overdue }) : null;
  }
  if (item.since) {
    const moment = new Date(item.since);
    if (!Number.isFinite(moment.getTime())) return null;
    const today = dayInOrganizationTimezone(now);
    const day = dayInOrganizationTimezone(moment);
    const ago = dayDelta(day, today);
    return Object.freeze({
      dateTime: item.since,
      text: formatQueueDay(day, today),
      word: ago <= 0 ? "сегодня" : ago === 1 ? "вчера" : `${ago} дн назад`,
      overdue: false,
    });
  }
  const days = item.waitingDays ?? null;
  if (days !== null && Number.isSafeInteger(days) && days >= 0) {
    return Object.freeze({ dateTime: null, text: null, word: days === 0 ? "сегодня" : `ждёт ${days} дн`, overdue: false });
  }
  return null;
}

const DATE_LABEL = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** «Суббота, 26 сентября» — день Бишкека под заголовком «Сегодня». */
export function todayDateLabel(day: string): string {
  const text = DATE_LABEL.format(new Date(`${day}T12:00:00Z`));
  return text.charAt(0).toLocaleUpperCase("ru") + text.slice(1);
}
