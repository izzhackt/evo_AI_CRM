/**
 * Дело студента «сначала работа» (решение владельца 26.09.2026,
 * docs/PLAN_CHANGES.md): чистая логика вида дела без React — строки
 * «Обзора» из уже прочитанных данных. По ней работают страница, статический
 * рендер и unit-тест. Новых чтений и команд здесь нет.
 */
import type { AgentSuggestion, HandoffNote } from "../../../lib/agent-suggestions-contract.ts";
import type { StaffAiConsent } from "../../../lib/ai-agents/consent.ts";
import type { PlatformAdmissionsTask } from "../../../lib/platform-admissions-task-contract.ts";
import type { PlatformApplicationQueueRow } from "../../../lib/platform-application-contract.ts";
import type { CaseChatMessage, CaseChatPage } from "../../../lib/platform-case-chat-contract.ts";
import type { LeadSaleConditions } from "../../../lib/lead-sale-conditions-contract.ts";
import type { StudentCaseChecklistCounts, StudentCaseQueueRow } from "../../../lib/platform-student-case-queue-contract.ts";
import type { StudentApplication } from "../../../lib/student-application-contract.ts";
import { dayInOrganizationTimezone } from "../../../lib/platform-task-deadline.ts";
import { compareQueueTasks, taskIsOpen, type QueueTask } from "../../../lib/v3/task-queue.ts";
import { financeMoney } from "../../../lib/platform-finance-entry-contract.ts";
import { studentProfileContactNote } from "../../../lib/v3/wording.ts";
import { formatQueueDay } from "../queue/due-bucket.ts";
import type { DocumentGroup } from "./document-types.ts";

/**
 * Строка дела из очереди 241 — этап, срок шага и версия для редактора шага.
 * `null` — строка не прочитана: этапа и редактора нет, шаг показывается из
 * самого дела без срока («нет чтения — нет числа»).
 */
export type CaseWorkRow = StudentCaseQueueRow | null;

/**
 * Открытые задачи дела в порядке «Задач»; «недоступно» — это не «задач нет».
 * «Нет доступа» — читатель «Ждут куратора» без права на само дело (281): задачи не читаются.
 */
export type CaseWorkTasks =
  | Readonly<{ kind: "ready"; tasks: readonly QueueTask[]; assignees: readonly Readonly<{ membershipId: string; displayName: string }>[] }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "forbidden" }>;

/** Последнее сообщение переписки по делу и её отметка. */
export type CaseWorkChatLine = Readonly<{
  authorName: string;
  /** Сообщение этого сотрудника: вместо имени — «Вы». */
  mine: boolean;
  /** Одна строка, до 140 знаков; вложение без текста — его подпись. */
  text: string;
  createdAt: string;
}>;

export type CaseWorkChat =
  | Readonly<{ kind: "ready"; awaitState: CaseChatPage["thread"]["awaitState"]; last: CaseWorkChatLine | null }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "unavailable" }>;

/** Всё, что вид дела читает сверх профиля (`readProfileTarget`). */
/**
 * Предложение агента и страница передачи (миграция 383). `suggestion` — текущее предложение шага или null (нет или не
 * прочитано); страница передачи — последняя заметка «Передача дела» (`ready`), «не прочитана» (`unavailable`) или не читалась
 * на этой вкладке (`not_read`). Id запросов кнопок — свежие на каждое чтение страницы.
 */
export type CaseWorkAgent = Readonly<{
  suggestion: AgentSuggestion | null;
  /** Чтение предложения: `unavailable` — не удалось (честное слово на экране), `forbidden` — права нет (ничего не показываем). */
  suggestionRead: "ready" | "forbidden" | "unavailable";
  handoff: Readonly<{ kind: "ready"; note: HandoffNote | null }> | Readonly<{ kind: "unavailable" }> | Readonly<{ kind: "not_read" }>;
  nextStepRequestId: string;
  handoffRequestId: string;
}>;

export type CaseWorkRead = Readonly<{
  row: CaseWorkRow;
  tasks: CaseWorkTasks;
  chat: CaseWorkChat;
  /** Admin выбирает куратора (флаг `needs_curator` чтения 182). */
  needsCurator: boolean;
  /**
   * Дело ждёт приёма передачи из продаж (флаг `awaiting_ack`). У дела без
   * передачи (добавлено поступлением, 281; одобренная анкета) принимать нечего:
   * «Приём дела» в «Сведениях» не показывается. Нет строки очереди — неизвестно.
   */
  awaitingAck?: boolean | null;
  /** Открытый запрос удаления аккаунта из портала (чтение 196, только Admin). */
  deletionRequested: boolean;
  /**
   * Согласие студента на ИИ-помощников для чипа шапки (миграция 320, `staff_student_ai_consent_v1`). Нет поля или null —
   * не читали, нет права или сбой: чип не рисуется.
   */
  aiConsent?: StaffAiConsent | null;
  /** «Предложить шаг» и «Передача» (миграция 383); нет поля — читатель «Ждут куратора» или чтение не делалось. */
  agent?: CaseWorkAgent | null;
  /** Сегодня в Бишкеке. */
  today: string;
  /** Момент чтения: одинаковые сроки при рендере и гидрации. */
  nowIso: string;
}>;

/** Задача дела в строке «Задач» (`TaskQueueRow`): тот же вид, что даёт очередь задач по студентам. */
export function caseQueueTask(
  task: PlatformAdmissionsTask,
  studentDisplayName: string,
  caseState: "pending" | "active" | "closed",
): QueueTask {
  return Object.freeze({
    kind: "case", key: `case:${task.caseTaskId}`, id: task.caseTaskId, title: task.title, description: null,
    status: task.status, priority: task.priority, dueOn: task.dueOn, dueAt: task.dueAt, version: task.version,
    assigneeMembershipId: task.assigneeMembershipId, assigneeDisplayName: task.assigneeDisplayName,
    creatorMembershipId: null, studentCaseId: task.studentCaseId, studentDisplayName,
    caseState: caseState === "pending" ? null : caseState, studentVisible: task.studentVisible,
    fromChat: false, updatedAt: task.updatedAt,
  });
}

/** Открытые задачи дела по сроку, как в «Задачах»: просроченные первыми, без срока — в конце. */
export function caseOpenTasks(
  tasks: readonly PlatformAdmissionsTask[],
  studentDisplayName: string,
  caseState: "pending" | "active" | "closed",
): readonly QueueTask[] {
  return Object.freeze(tasks
    .filter((task) => taskIsOpen(task.status))
    .map((task) => caseQueueTask(task, studentDisplayName, caseState))
    .sort(compareQueueTasks("open")));
}

/** Сколько открытых задач «Обзор» показывает сразу; остальные — по «Показать ещё». */
export const CASE_TASKS_SHOWN = 6;

/**
 * Числа чек-листа из уже прочитанных документов дела — те же, что строка
 * очереди 241 считает по `document_slots` (удалённые пункты не входят).
 */
export function caseChecklistCounts(groups: readonly DocumentGroup[]): StudentCaseChecklistCounts {
  const counts = { total: 0, submitted: 0, correctionRequired: 0, rejected: 0, approved: 0, missing: 0 };
  for (const group of groups) {
    if (group.kind !== "active") continue;
    for (const item of group.items) {
      counts.total += 1;
      if (item.status === "submitted") counts.submitted += 1;
      else if (item.status === "correction_required") counts.correctionRequired += 1;
      else if (item.status === "rejected") counts.rejected += 1;
      else if (item.status === "approved") counts.approved += 1;
      else counts.missing += 1;
    }
  }
  return Object.freeze(counts);
}

function oneLine(value: string, limit: number): string {
  const text = value.replace(/\s+/gu, " ").trim();
  return Array.from(text).length > limit ? `${Array.from(text).slice(0, limit - 1).join("")}…` : text;
}

/**
 * Строка «Переписки» из страницы чтения `case_chat_read_page_v1`: последнее
 * сообщение и отметка. Чтение страницы ничего не пишет — отметку о
 * прочтении ставит только открытая переписка.
 */
export function caseChatWork(page: CaseChatPage, actorMembershipId: string): CaseWorkChat {
  const last: CaseChatMessage | null = page.messages.reduce<CaseChatMessage | null>(
    (latest, message) => latest === null || BigInt(message.sequenceId) > BigInt(latest.sequenceId) ? message : latest,
    null,
  );
  return Object.freeze({
    kind: "ready",
    awaitState: page.thread.awaitState,
    last: last === null ? null : Object.freeze({
      authorName: last.authorName,
      mine: last.authorMembershipId === actorMembershipId,
      text: oneLine(last.body || last.attachmentLabel || "Вложение", 140),
      createdAt: last.createdAt,
    }),
  });
}

const BISHKEK_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bishkek", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Момент в плотной строке: «22.09 14:30» по Бишкеку; год — только не текущий («03.01.27 09:00»). */
export function caseMomentLabel(iso: string, today: string): string {
  const moment = new Date(iso);
  return `${formatQueueDay(dayInOrganizationTimezone(moment), today)} ${BISHKEK_TIME.format(moment)}`;
}

/** Заявка «Обзора» одной строкой: вуз · программа, статус, «основной» и дедлайн. */
export type CaseApplicationLine = Readonly<{
  id: string;
  title: string;
  status: string;
  primary: boolean;
  deadlineOn: string | null;
}>;

/** Основной вариант первым, остальные — в порядке чтения. */
export function caseApplicationLines(applications: readonly PlatformApplicationQueueRow[]): readonly CaseApplicationLine[] {
  return Object.freeze([...applications]
    .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary))
    .map((application) => Object.freeze({
      id: application.universityApplicationId,
      title: application.programName ? `${application.institutionName} · ${application.programName}` : application.institutionName,
      status: application.status,
      primary: application.isPrimary,
      deadlineOn: application.universityDeadlineOn,
    })));
}

/**
 * Состояние «Доступа к порталу» одним словом. Сам доступ проверяет только
 * кнопка в «Настроить»: без анкеты состояние не прочитано, и строка это
 * называет, а не угадывает.
 */
export function casePortalStatus(application: StudentApplication | null): Readonly<{ text: string; tone: "muted" | "warn" | "ok" }> {
  if (application === null) return { text: "не проверен", tone: "muted" };
  if (application.status === "approved") return { text: "анкета одобрена", tone: "ok" };
  if (application.status === "rejected") return { text: "анкета отклонена", tone: "muted" };
  return { text: "анкета ждёт решения", tone: "warn" };
}

/**
 * Контакт «Сведений»: значение и пометка его состояния. `note` - null, когда
 * значение подтверждено или пришло от клиента лида (у него состояния нет).
 */
export type CaseContact = Readonly<{ value: string; note: string | null }>;
export type CaseContacts = Readonly<{ phone: CaseContact | null; email: CaseContact | null }>;

/**
 * Телефон и почта студента для «Сведений» (Э4). Первым идёт клиент лида, если
 * лид прочитан: это контакт, который ведёт продажа. Дело прямого студента
 * (добавлено поступлением или импортом) лида для чтения не имеет - лид у него
 * `converted`, лидовые чтения такие лиды не отдают, - поэтому контакт берётся
 * из полей анкеты `mobile_phone` и `student_email` с пометкой их состояния.
 * Анкета читается правом `profile.read.full`, как вкладка «Анкета»: нет чтения -
 * `fields` равно null и контактов нет, а не пустые поля.
 */
export function caseContacts(
  client: Readonly<{ phone: string | null; email: string | null }>,
  fields: Readonly<{ fields: readonly Readonly<{ key: string; value: string | null; state: string }>[] }> | null,
): CaseContacts {
  const pick = (own: string | null, key: string): CaseContact | null => {
    const ownValue = own?.trim();
    if (ownValue) return Object.freeze({ value: ownValue, note: null });
    const field = fields?.fields.find((item) => item.key === key);
    const value = field?.value?.trim();
    return field && value ? Object.freeze({ value, note: studentProfileContactNote(field.state) }) : null;
  };
  return Object.freeze({ phone: pick(client.phone, "mobile_phone"), email: pick(client.email, "student_email") });
}

/** Строка «Данных продажи»: подпись и значение; `day` - день `YYYY-MM-DD` для `<time>`. */
export type CaseSaleRow = Readonly<{ key: string; label: string; value: string; day?: string }>;
export type CaseSaleBlock = Readonly<{ key: "sale" | "wishes" | "education" | "conditions"; title: string; rows: readonly CaseSaleRow[] }>;

const BUDGET_PERIODS: Readonly<Record<string, string>> = { year: "в год", program: "за программу" };

/** «1 500,00 USD»; сумма без валюты не бывает (чтение держит пару), текст вместо суммы - как его ввели. */
function saleMoney(minor: number | null, currency: string | null, raw: string): string | null {
  if (minor !== null && currency !== null) return financeMoney(String(minor), currency);
  return raw.trim() || null;
}

/** `YYYY-MM-DD` -> `ДД.ММ.ГГГГ`: дата договора может быть из прошлых лет, год нужен. */
function saleDay(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}.${month}.${year}`;
}

/**
 * «Данные продажи» дела только чтением (290): те же блоки и подписи, что формы
 * карточки лида («Условия продажи», «Пожелания», «Образование», «Условия»), но
 * без полей: пустое не рисуется, блок без значений не рисуется. Деньги, которых
 * нет у читателя (ему закрыт финансовый раздел дела), сервер отдаёт пустыми -
 * строки тогда просто нет. Ключей базы на экране нет: период бюджета - слово.
 */
export function caseSaleBlocks(conditions: LeadSaleConditions): readonly CaseSaleBlock[] {
  const text = (key: string, label: string, value: string): CaseSaleRow | null => {
    const trimmed = value.trim();
    return trimmed ? { key, label, value: trimmed } : null;
  };
  const budget = saleMoney(conditions.conditionsBudgetMinor, conditions.conditionsBudgetCurrency, conditions.conditionsBudgetRaw);
  const period = conditions.conditionsBudgetPeriod ? BUDGET_PERIODS[conditions.conditionsBudgetPeriod] ?? null : null;
  const blocks: readonly Readonly<{ key: CaseSaleBlock["key"]; title: string; rows: readonly (CaseSaleRow | null)[] }>[] = [
    { key: "sale", title: "Условия продажи", rows: [
      text("service_label", "Услуга/пакет", conditions.serviceLabel),
      conditions.signingDate ? { key: "signing_date", label: "Дата продажи", value: saleDay(conditions.signingDate), day: conditions.signingDate } : null,
      text("service_cost", "Сумма", saleMoney(conditions.serviceCostMinor, conditions.serviceCostCurrency, conditions.serviceCostRaw) ?? ""),
      text("paid", "Оплачено", saleMoney(conditions.paidMinor, conditions.paidCurrency, conditions.paidRaw) ?? ""),
      text("payment_note", "Заметка об оплате", conditions.paymentNote),
    ] },
    { key: "wishes", title: "Пожелания", rows: [
      text("wishes_countries", "Страны", conditions.wishesCountries),
      text("wishes_study_fields", "Направления", conditions.wishesStudyFields),
      text("wishes_education_level", "Уровень образования", conditions.wishesEducationLevel),
      text("wishes_intake_year", "Год поступления", conditions.wishesIntakeYear),
      text("wishes_intake_season", "Сезон поступления", conditions.wishesIntakeSeason),
      text("wishes_universities", "Интересующие университеты", conditions.wishesUniversities),
    ] },
    { key: "education", title: "Образование", rows: [
      text("education_current", "Текущее образование", conditions.educationCurrent),
      text("education_grade", "Класс / курс", conditions.educationGrade),
      text("education_marks", "Оценки", conditions.educationMarks),
      text("education_english", "Уровень английского", conditions.educationEnglish),
      text("education_certificates", "Сертификаты", conditions.educationCertificates),
    ] },
    { key: "conditions", title: "Условия", rows: [
      text("conditions_budget", "Бюджет", [budget, budget ? period : null].filter(Boolean).join(" ")),
      text("conditions_scholarship", "Стипендия", conditions.conditionsScholarship),
      text("conditions_note", "Ограничения и пожелания", conditions.conditionsNote),
    ] },
  ];
  return blocks
    .map((block) => ({ key: block.key, title: block.title, rows: block.rows.filter((row): row is CaseSaleRow => row !== null) }))
    .filter((block) => block.rows.length > 0);
}

/**
 * Строка у названия свёрнутой группы: сумма и день продажи, если они есть,
 * иначе названия заполненных блоков.
 */
export function caseSaleSummary(blocks: readonly CaseSaleBlock[]): string {
  const rows = blocks.find((block) => block.key === "sale")?.rows ?? [];
  const lead = ["service_cost", "signing_date"].flatMap((key) => rows.find((row) => row.key === key)?.value ?? []);
  return lead.length > 0 ? lead.join(" · ") : blocks.map((block) => block.title.toLowerCase()).join(", ");
}

/** id группы «Доступ к порталу» — её раскрывает «⋯ → Доступ к порталу» (тот же якорь, что у Lead 360). */
export const CASE_PORTAL_GROUP_ID = "portal-access";

/** id группы «Данные продажи» — `?panel=sales` и `#sale-conditions` раскрывают её. */
export const CASE_SALES_GROUP_ID = "sales-data";

/**
 * Главное действие дела по состоянию (Э4): «Принять дело», пока дело ждёт
 * ответа этого куратора (`pending` — `studentsHandoffPending`, просмотр роли не
 * отвечает). У этапов поступления своей команды нет — иначе действия нет.
 */
export function casePrimaryAction(input: Readonly<{ handoffPending: boolean; preview: boolean }>): "accept" | null {
  return input.handoffPending && !input.preview ? "accept" : null;
}

/** Якорь шапки дела («Этап», «Что дальше», «Состояние») — цель событий шага и состояния в «Истории». */
export const CASE_HEADER_ID = "case-header";
/** Якорь «Сведений» (куратор, «Передал», «Приём дела», направление) — цель событий куратора и передачи в «Истории». */
export const CASE_FACTS_ID = "case-facts";
