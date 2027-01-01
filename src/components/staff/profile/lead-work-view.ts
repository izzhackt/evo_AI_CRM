/**
 * Lead 360 как рабочая карточка (Э4, 27.09.2026): чистая логика без React —
 * главное действие по состоянию, строки свёрнутых групп правки, лента и
 * «последний контакт». По ней рисуют `LeadWorkParts`, статический рендер и
 * unit-тест. Всё — из уже прочитанных данных: нет чтения — нет строки.
 */
import type { LeadSaleConditions } from "../../../lib/lead-sale-conditions-contract.ts";
import type { PlatformSalesStage } from "../../../lib/platform-sales-contract.ts";
import type { LeadTimelineEvent } from "../../../lib/v3/lead-timeline.ts";
import { dayInOrganizationTimezone } from "../../../lib/platform-task-deadline.ts";
import { moneyAmount } from "./case-money-view.ts";
import {
  callContact, callOutcomeText, callPeopleText, callPressWords, callRecordingText, callResultText, callTalkText, callTitle,
  type LeadCall, type LeadCallPress, type LeadCallRecordings,
} from "../../../lib/v3/telephony-lead-calls.ts";

/** id панели «Что дальше»: её открывают главное действие и «Изменить» в шапке (`popoverTarget`). */
export const LEAD_STEP_DRAWER_ID = "lead-next-step";

/** Якорь подтверждения вручную наверху вкладки «Договор и оплата» лида: туда ведёт «Изменить» полосы «Передача». */
export const LEAD_GATE_ANCHOR = "handoff-confirm";

/** Адрес формы «Добавить продажу» отчёта с уже выбранным лидом. */
export function leadSaleHref(leadId: string): string {
  return `/finance?${new URLSearchParams({ tab: "sales", new: "true", lead: leadId }).toString()}`;
}

export type LeadPrimaryAction =
  | Readonly<{ kind: "step" }>
  | Readonly<{ kind: "sale"; href: string }>
  | Readonly<{ kind: "case"; href: string }>;

/**
 * Одно главное действие лида по состоянию:
 * - после передачи — «Открыть дело» (нейтральное: работа ушла в поступление),
 *   если дело открывается этому сотруднику; иначе действия нет;
 * - «Потенциальные лиды» и право записывать продажи — «Оформить продажу»;
 * - право вести лид — «Записать следующий шаг»;
 * - иначе — ничего (просмотр роли, только чтение).
 */
export function leadPrimaryAction(input: Readonly<{
  leadId: string;
  stage: PlatformSalesStage;
  handedOff: boolean;
  caseHref: string | null;
  canManageWorkflow: boolean;
  canRegisterSale: boolean;
}>): LeadPrimaryAction | null {
  if (input.handedOff) return input.caseHref ? { kind: "case", href: input.caseHref } : null;
  if (input.stage === "potential" && input.canRegisterSale) return { kind: "sale", href: leadSaleHref(input.leadId) };
  return input.canManageWorkflow ? { kind: "step" } : null;
}

type GateFormsInput = Readonly<{
  contractConfirmed: boolean;
  firstPaymentReceivedDate: string | null;
  canConfirmContract: boolean;
  canConfirmFirstPayment: boolean;
  canOverrideGate: boolean;
  normalHandoffAllowed: boolean;
}>;

/**
 * Какие формы подтверждения вручную (верх вкладки «Договор и оплата» лида)
 * есть у этого сотрудника — та же проверка, что у `HandoffGateForms`:
 * подсказка интерфейса, решает сервер.
 */
export function handoffGateForms(gate: GateFormsInput, preview: boolean): Readonly<{ contract: boolean; payment: boolean; override: boolean }> {
  return {
    contract: !preview && !gate.contractConfirmed && gate.canConfirmContract,
    payment: !preview && gate.contractConfirmed && !gate.firstPaymentReceivedDate && gate.canConfirmFirstPayment,
    override: !preview && gate.canOverrideGate && !gate.normalHandoffAllowed,
  };
}

/** Есть ли у сотрудника хоть одна форма подтверждения вручную: тогда у лида есть вкладка «Договор и оплата». */
export function hasHandoffGateForms(gate: GateFormsInput, preview: boolean): boolean {
  const forms = handoffGateForms(gate, preview);
  return forms.contract || forms.payment || forms.override;
}

type ContractWriteInput = Readonly<{
  canManageTemplates: boolean;
  canGenerateContract: boolean;
  canReviewContract: boolean;
  canManagePostContract: boolean;
  canReviewReport: boolean;
  drafts: ReadonlyArray<Readonly<{ status: string }>>;
  reports: ReadonlyArray<Readonly<{ status: string }>>;
}>;

/**
 * Есть ли в договорном процессе дела что изменить этому сотруднику — те же
 * флаги, что открывают формы `ContractDraftReportWorkspace` (проверка —
 * только у черновика): подсказка интерфейса, решает сервер.
 */
export function contractWorkspaceWritable(workspace: ContractWriteInput): boolean {
  return workspace.canManageTemplates || workspace.canGenerateContract || workspace.canManagePostContract
    || (workspace.canReviewContract && workspace.drafts.some((draft) => draft.status === "draft"))
    || (workspace.canReviewReport && workspace.reports.some((report) => report.status === "draft"));
}

/** Сумма из минимальных единиц, тем же видом, что у денег дела: «1 500 USD», «1 500,50 USD». Число и валюту не разрываем. */
export function leadMoney(minor: number | null, currency: string | null): string | null {
  return minor === null || !currency ? null : moneyAmount(String(minor), currency).replace(/ (?=[A-Z]{3}$)/u, "\u00a0");
}

const joined = (parts: readonly (string | null | undefined)[]): string | null => {
  const shown = parts.map((part) => part?.trim()).filter((part): part is string => Boolean(part));
  return shown.length > 0 ? shown.join(" · ") : null;
};

/** Строка свёрнутой группы: что уже заполнено; null — ничего. */
export function leadGroupSummaries(conditions: LeadSaleConditions): Readonly<{
  sale: string | null; wishes: string | null; education: string | null; conditions: string | null;
}> {
  const cost = leadMoney(conditions.serviceCostMinor, conditions.serviceCostCurrency);
  const paid = leadMoney(conditions.paidMinor, conditions.paidCurrency);
  const budget = leadMoney(conditions.conditionsBudgetMinor, conditions.conditionsBudgetCurrency);
  return {
    sale: joined([conditions.serviceLabel, cost, paid ? `оплачено ${paid}` : null]),
    wishes: joined([conditions.wishesCountries, conditions.wishesStudyFields, conditions.wishesIntakeYear]),
    education: joined([conditions.educationCurrent, conditions.educationEnglish]),
    conditions: joined([budget ? `бюджет ${budget}` : null, conditions.conditionsScholarship]),
  };
}

export type LeadFeedNote = Readonly<{ body: string; authorDisplayName: string; createdAt: string }>;
export type LeadFeedEvent = Readonly<{ key: string; at: string; text: string }>;
export type LeadFeedItem =
  | Readonly<{ kind: "note"; at: string; note: LeadFeedNote }>
  | Readonly<{ kind: "event"; at: string; event: LeadFeedEvent }>
  | Readonly<{ kind: "journal"; at: string; event: LeadTimelineEvent }>
  | Readonly<{ kind: "call"; at: string; call: LeadCall }>;

/**
 * Лента лида: заметки, события и звонки — новые сверху. События приходят только на
 * первую страницу заметок: на более ранних страницах лента — только заметки,
 * иначе события повторялись бы на каждой странице. Звонки приходят уже в окне
 * своей страницы заметок (`leadCallsWindow`): каждый — на той странице, где по
 * времени стоят заметки рядом с ним, а не все сразу и не повторно. `journal` —
 * события CRM (432: этап, ответственный, задачи), прочитаны тем же окном, что звонки.
 */
export function leadFeed(
  notes: readonly LeadFeedNote[],
  events: readonly LeadFeedEvent[],
  firstPage: boolean,
  calls: readonly LeadCall[] = [],
  journal: readonly LeadTimelineEvent[] = [],
): readonly LeadFeedItem[] {
  const items: LeadFeedItem[] = notes.map((note) => ({ kind: "note", at: note.createdAt, note }));
  if (firstPage) {
    for (const event of events) {
      if (Number.isFinite(Date.parse(event.at))) items.push({ kind: "event", at: event.at, event });
    }
  }
  for (const event of journal) items.push({ kind: "journal", at: event.at, event });
  for (const call of calls) {
    if (Number.isFinite(Date.parse(call.startedAt))) items.push({ kind: "call", at: call.startedAt, call });
  }
  // Стабильно: при равном времени заметка раньше события, событие раньше звонка, порядок чтения сохраняется.
  return items
    .map((item, index) => ({ item, index, time: Date.parse(item.at) }))
    .sort((a, b) => (b.time - a.time) || (a.index - b.index))
    .map(({ item }) => item);
}

type LastContactWhat = "заметка" | "переписка" | "звонок" | "пропущенный звонок";

/**
 * «Последний контакт» — самое новое из прочитанного: заметка первой страницы,
 * обновление связанной переписки или звонок (отвеченный — контакт; входящий без
 * ответа — обращение клиента; исходящий без ответа и идущий вызов — не контакт,
 * см. `callContact`). Слово говорит, что это было: заметка — не звонок, и мы не
 * называем её звонком.
 */
export function leadLastContact(
  latestNote: string | null,
  conversations: readonly Readonly<{ updatedAt: string }>[],
  calls: readonly LeadCall[] = [],
): Readonly<{ at: string; what: LastContactWhat }> | null {
  const candidates: Readonly<{ at: string | null; what: LastContactWhat }>[] = [
    { at: latestNote, what: "заметка" },
    ...conversations.map((conversation) => ({ at: conversation.updatedAt, what: "переписка" as const })),
    ...calls.map((call) => callContact(call) ?? { at: null, what: "звонок" as const }),
  ];
  let best: Readonly<{ at: string; what: LastContactWhat }> | null = null;
  for (const { at, what } of candidates) {
    if (!at || !Number.isFinite(Date.parse(at))) continue;
    if (best === null || Date.parse(at) > Date.parse(best.at)) best = { at, what };
  }
  return best;
}

const TIME = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bishkek" });

/** Метка времени ленты: «ДД.ММ ЧЧ:ММ», другой год — «ДД.ММ.ГГ ЧЧ:ММ» (время Бишкека). */
export function leadMoment(value: string, now: Date): string {
  const day = dayInOrganizationTimezone(new Date(value));
  const today = dayInOrganizationTimezone(now);
  const [year, month, date] = day.split("-");
  const dayText = year === today.slice(0, 4) ? `${date}.${month}` : `${date}.${month}.${year.slice(2)}`;
  return `${dayText} ${TIME.format(new Date(value))}`;
}

/** Дата `YYYY-MM-DD` → «ДД.ММ», другой год — «ДД.ММ.ГГ». */
export function leadDay(day: string, today: string): string {
  const [year, month, date] = day.split("-");
  return year === today.slice(0, 4) ? `${date}.${month}` : `${date}.${month}.${year.slice(2)}`;
}

export type LeadCallRowView = Readonly<{
  /** «Входящий звонок» / «Исходящий звонок». */
  title: string;
  /** Итог словами: «разговор 2 мин 05 с», «пропущен», «занято»… */
  outcome: string;
  /** Маска номера · кто говорил (или кого вызывали) · состояние записи; null — сказать нечего. */
  details: string | null;
  /** «Результат: Дозвонился · Имя · 17.10 14:20»; null — результата нет. */
  result: string | null;
  /** Результат без приставки («Дозвонился», «Перезвонить 18.10»): строка «Итог: …» у отмеченного звонка; null — не отмечен. */
  resultLabel: string | null;
  /** «Перезвонить 18.10» у нажатого «Перезвонить» для подписи кнопки; null — не нажато. */
  callbackLabel: string | null;
  /** Слова трёх нажатий для этого направления: у входящего «Поговорили», у исходящего «Дозвонился». */
  pressWords: Readonly<Record<LeadCallPress, string>>;
  /** Кто говорил и сколько — подпись «Слушать · Менеджер Первый, 2 мин 20 с»; пустое — нечего сказать. */
  recordingContext: Readonly<{ who: string | null; talk: string | null }>;
}>;

/**
 * Момент звонка: за последний час — «38 мин назад», за сутки — «3 ч назад», дальше — как у остальной
 * ленты («ДД.ММ ЧЧ:ММ»). Точное время остаётся в `title` и `dateTime`.
 */
export function leadCallMoment(value: string, now: Date): Readonly<{ label: string; exact: string }> {
  const exact = leadMoment(value, now);
  const age = now.getTime() - Date.parse(value);
  if (!Number.isFinite(age) || age < 0 || age >= 24 * 3_600_000) return { label: exact, exact };
  if (age < 60_000) return { label: "только что", exact };
  if (age < 3_600_000) return { label: `${Math.floor(age / 60_000)}\u00A0мин назад`, exact };
  return { label: `${Math.floor(age / 3_600_000)}\u00A0ч назад`, exact };
}

/**
 * Слова одной строки звонка в «Ленте» лида из того, что отдала база: ничего не
 * выдумывается (нет разговора из сверки — «время уточняется», нет записи — ничего), полного
 * номера и ссылки на запись в данных нет. Маска номера повторяется в каждой строке, только когда
 * в ленте больше одного номера (`showPhone`): иначе она одна и та же и есть в «Контактах».
 */
export function leadCallRow(
  call: LeadCall,
  now: Date,
  recordings: LeadCallRecordings | null = null,
  options: Readonly<{ showPhone?: boolean }> = {},
): LeadCallRowView {
  const today = dayInOrganizationTimezone(now);
  const resultText = callResultText(call, (day) => leadDay(day, today));
  // Записи прочитаны (срез T6): состояние записи говорит блок записи под строкой («Слушать», «Запись
  // удалена по сроку хранения»), а не мелкая строка; не прочитаны — слова состояния, как в T5.
  const details = [options.showPhone === false ? null : call.phone, callPeopleText(call), recordings === null ? callRecordingText(call.recording) : null]
    .filter((part): part is string => Boolean(part));
  const resultParts = [call.resultByName, call.resultAt ? leadMoment(call.resultAt, now) : null].filter((part): part is string => Boolean(part));
  const talk = callTalkText(call);
  const base = callOutcomeText(call);
  return {
    title: callTitle(call),
    // «разговор 2 мин 05 с»; пока сверка не принесла время — «разговор, время уточняется», не ноль и не длительность вебхука.
    outcome: talk ? (call.talkSeconds === null ? `${base}, ${talk}` : `${base} ${talk}`) : base,
    details: details.length > 0 ? details.join(" · ") : null,
    result: resultText ? `Результат: ${[resultText, ...resultParts].join(" · ")}` : null,
    resultLabel: resultText,
    callbackLabel: call.resultCode === "callback" ? resultText : null,
    pressWords: callPressWords(call.direction),
    recordingContext: { who: call.managerName, talk: call.talkSeconds === null ? null : talk },
  };
}
