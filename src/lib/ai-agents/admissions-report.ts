/**
 * «Отчёт ОЗО» (инструмент `admissions_report`): база считает числа и отдаёт постоянные коды (направление, страна, этап,
 * статусы, виды сроков), а здесь они переводятся в слова тех же экранов CRM, чтобы агент не видел сырых ключей:
 * этап — колонка «Воронки поступления» доски этой страны, статусы — словарь `wording.ts`, виды сроков — как у сторожа
 * сроков (миграция 450), имена — «Имя Ф.», как в CRM.
 *
 * Чистый модуль без server-only: его читают обработчик MCP и тесты. Неизвестные поля ответа базы не трогаются.
 */
import { shortPersonName } from "../../components/staff/queue/person-name.ts";
import {
  admissionsPipelineDirectionOfCountry,
  columnFor,
  pipelineStepsFor,
  stageLabel,
} from "../admissions-pipeline-steps.ts";
import { ADMISSIONS_PIPELINE_STAGES, type AdmissionsPipelineStage } from "../platform-admissions-pipeline-contract.ts";
import { STAFF_DIRECTIONS, staffDirectionLabel, studyCountryName } from "../study-countries.ts";
import { applicationStatus, caseCloseOutcome } from "../v3/wording.ts";
import { AI_AGENT_LIMITS } from "./contract.ts";

type Row = Record<string, unknown>;

const NO_DIRECTION = "направление не указано";
const NO_COUNTRY = "страна не указана";
const NO_STAGE = "этап не определён";
const NO_VISA_ITEMS = "в списке дела нет пунктов «Для визы»";
const NO_PASSPORT_DATE = "даты в анкете нет";
const OTHER = "другое";

/**
 * Откуда дата паспорта или визы. Даты паспорта вводят в анкете в деле (не путать с анкетой, которую студент заполняет на
 * сайте); визовые записи никто не пишет.
 */
const DEADLINE_SOURCE: Readonly<Record<string, string>> = {
  anketa: "анкета в деле, проверено сотрудником",
  anketa_unconfirmed: "анкета в деле, сотрудником не проверено",
  visa_record: "старая визовая запись, их сейчас не ведут",
};

/**
 * Виды сроков: задача и пункт документов — свои, заявки — как их называет сторож сроков в базе (миграция 450). Сроки
 * действия названы «кончается …», чтобы агент не принял дату окончания паспорта или визы за срок сдачи документов.
 */
const DEADLINE_KIND: Readonly<Record<string, string>> = {
  task: "задача",
  document: "документ",
  application: "подача заявки",
  partner_reply: "ответ партнёра",
  correction: "исправления по заявке",
  offer: "ответ на оффер",
  passport_expiry: "кончается паспорт",
  visa_expiry: "кончается виза",
  eval_expiry: "кончается eVAL",
  entry_visa_expiry: "кончается въездная виза",
};
/** Те же сроки, когда дата уже прошла. */
const EXPIRED_KIND: Readonly<Record<string, string>> = {
  passport_expiry: "паспорт уже кончился",
  visa_expiry: "виза уже кончилась",
  eval_expiry: "eVAL уже кончился",
  entry_visa_expiry: "въездная виза уже кончилась",
};

const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const directionWord = (code: unknown): string => staffDirectionLabel(text(code)) ?? NO_DIRECTION;
const countryWord = (code: unknown): string => {
  const value = text(code);
  return (value === null ? null : studyCountryName(value, "ru")) ?? NO_COUNTRY;
};
const personWord = (name: unknown): string | null => {
  const value = text(name);
  return value === null ? null : shortPersonName(value);
};

/** Доска дела: по стране дела, а без неё — по направлению (у «Европы» без страны общая доска). */
function boardOf(direction: unknown, country: unknown): string | null {
  return admissionsPipelineDirectionOfCountry(text(country)) ?? (text(direction) === "EUROPE" ? null : text(direction));
}

/** Слово колонки доски, где стоит карточка дела; null — ключ не из списка этапов, на экран он не попадает. */
const columnWord = (stage: unknown, direction: unknown, country: unknown): string =>
  stageLabel(text(stage), boardOf(direction, country)) ?? NO_STAGE;

/** Коды-ключи объекта «код -> число» → «слово -> число»; разные коды с одним словом складываются. */
function byWord(value: unknown, word: (code: string) => string | null): Record<string, number> {
  const result: Record<string, number> = {};
  if (!isRow(value)) return result;
  for (const [code, amount] of Object.entries(value)) {
    const label = word(code) ?? OTHER;
    result[label] = (result[label] ?? 0) + count(amount);
  }
  return result;
}

/** Имена в строке списка — «Имя Ф.»; коды направления, страны и этапа — словами. */
function caseRow(item: Row): Row {
  const next: Row = { ...item };
  if ("student_name" in next) next.student_name = personWord(next.student_name);
  if ("curator_name" in next) next.curator_name = personWord(next.curator_name);
  if ("direction" in next) next.direction = directionWord(item.direction);
  if ("country" in next) next.country = countryWord(item.country);
  if ("stage" in next) next.stage = columnWord(item.stage, item.direction, item.country);
  if ("kind" in next) {
    const expired = typeof item.days_left === "number" && item.days_left < 0 ? EXPIRED_KIND[String(item.kind)] : undefined;
    next.kind = expired ?? DEADLINE_KIND[String(item.kind)] ?? "срок";
  }
  if ("source" in next) {
    const source = DEADLINE_SOURCE[String(item.source)];
    if (source === undefined) delete next.source;
    else next.source = source;
  }
  // Паспорт у дел на визе и выезде: дата из анкеты в деле или прямо «даты нет», а не пустота.
  if ("passport_expires_on" in next) {
    const due = text(next.passport_expires_on);
    next.passport_expires_on = due ?? NO_PASSPORT_DATE;
    if (due !== null) next.passport_source = DEADLINE_SOURCE[next.passport_confirmed === true ? "anketa" : "anketa_unconfirmed"];
    delete next.passport_confirmed;
  }
  // Ноль «не загружено» у дела без визовых пунктов читался бы как «всё собрано».
  if (next.visa_documents_total === 0) {
    delete next.visa_documents_total;
    delete next.visa_documents_missing;
    delete next.visa_documents_on_correction;
    delete next.visa_documents_waiting_review;
    delete next.visa_documents_missing_names;
    next.visa_documents = NO_VISA_ITEMS;
  }
  // У сроков действия паспорта и визы названия нет: пустое поле не передаётся.
  if (next.title === null) delete next.title;
  return next;
}

const caseRows = (value: unknown): Row[] => rows(value).map(caseRow);

/** Где в отчёте лежит список и из каких счётчиков складывается число строк, которое в нём должно быть всего. */
const LIST_TOTALS: readonly (readonly [string, ...string[]])[] = [
  ["pending_items", "totals.pending_cases"],
  ["stale_cases", "totals.stale"],
  ["without_next_step_items", "totals.without_next_step"],
  ["documents.missing_items", "documents.cases_with_missing"],
  ["documents.without_list_items", "documents.cases_without_list"],
  ["documents.correction_items", "documents.cases_on_correction"],
  ["documents.waiting_items", "documents.cases_waiting_review"],
  ["deadlines.overdue_items", "deadlines.overdue"],
  ["deadlines.upcoming_items", "deadlines.due_today", "deadlines.upcoming"],
  ["deadlines.passport_items", "deadlines.passports_expired", "deadlines.passports_expiring"],
  ["applications.waiting_items", "applications.waiting_answer"],
  ["applications.answers_in_period", "applications.answers_total"],
  ["visa_and_departure.items", "visa_and_departure.at_visa_stage", "visa_and_departure.at_insurance_stage", "visa_and_departure.at_predeparture_stage"],
  ["visa_and_departure.arrived_items", "visa_and_departure.arrived"],
  ["portal.never_signed_in_items", "portal.never_signed_in"],
  ["portal.not_open_items", "portal.not_open"],
  ["portal.waiting_reply_items", "totals.waiting_for_staff_reply_in_portal_chat"],
  ["closed_items", "movement.closed"],
];

const at = (report: Row, path: string): unknown =>
  path.split(".").reduce<unknown>((node, key) => (isRow(node) ? node[key] : undefined), report);

/** Списки обрезаны до `limit` строк: где строк меньше, чем всего, агент обязан это сказать, а не выдать часть за всё. */
function cutLists(report: Row): { list: string; shown: number; total: number }[] {
  return LIST_TOTALS.flatMap(([list, ...counters]) => {
    const shown = rows(at(report, list)).length;
    const total = counters.reduce((sum, path) => sum + count(at(report, path)), 0);
    return total > shown ? [{ list, shown, total }] : [];
  });
}

/** Списки, из которых можно убрать хвост, если отчёт не помещается: самые важные строки стоят в них первыми. */
const TRIMMABLE_LISTS: readonly string[] = [...LIST_TOTALS.map(([list]) => list), "longest_in_stage"];

const SIZE_NOTE = "Отчёт целиком не помещался, списки укорочены. Остальные строки видны в отчёте по стране или куратору.";

/**
 * Оговорки к данным едут вместе с числами: они нужны агенту при любой инструкции, в том числе сохранённой на проде.
 * Что здесь написано про вход: дата последнего входа в Supabase меняется только при вводе пароля или кода, обновление
 * сессии её не трогает.
 */
function notes(report: Row, trimmed: boolean, pendingWithoutSale: number): string[] {
  const list = [
    "«Без записи» и пустое поле значат, что в CRM нет записи, а не что работы не было: WhatsApp, звонки и открытие файлов действиями не считаются.",
    "Прошлых состояний CRM не хранит: с прошлым периодом сравнивай только действия.",
    "Статусов визы и дат вылета CRM не хранит, а сроки документов, ответа партнёра, исправлений, оффера, визы и въезда экраны CRM не задают: пусто не значит, что их нет.",
    "Вход в портал — это последний ввод пароля или кода: пока студент не вышел, новые заходы не записываются. «Входил за 7 и 30 дней» — не меньше указанного; «не входил» — не входил ни разу.",
    "Действия считаются по всем сотрудникам и делам, поэтому сумма по кураторам может быть меньше. Просроченные задачи включают напоминания о сроках и не сходятся с числом просроченных сроков.",
  ];
  const today = text(report.today);
  if (today !== null && isRow(report.period) && report.period.to === today) {
    list.push("Период включает сегодняшний, ещё не законченный день: с целым прошлым периодом сравнивай с этой оговоркой.");
  }
  if (pendingWithoutSale > 0) {
    list.push(`Дел в ожидании без продажи в CRM (обычно самостоятельная регистрация): ${pendingWithoutSale}. В «ждут передачи» они не входят, имён отчёт не даёт; к названным там студентам это не относится.`);
  }
  const hidden = count(at(report, "totals.hidden_from_board"));
  if (hidden > 0) {
    list.push(`Убранных с доски дел: ${hidden}. Они в работе и входят в итоги, документы, сроки и кураторов, но не в колонки досок, не в «30 дней в колонке» и не в визы и выезд.`);
  }
  if (count(at(report, "data_gaps.cases_with_unknown_stage_start")) > 0) {
    list.push("У части дел перевод в колонку не записан: их дни идут с передачи в поступление (у перенесённых из прежней системы это может быть день переноса).");
  }
  if (rows(report.cut_lists).length > 0) {
    list.push("Списки из cut_lists неполные: пиши «показаны N из M»; за остальными повтори с limit: 15 или по стране и куратору.");
  }
  if (trimmed) list.push(SIZE_NOTE);
  return list;
}

/**
 * Укладывает отчёт в предел ответа инструмента здесь, а не в обработчике MCP: тот режет только списки в корне и не говорит
 * какой. Пока не помещается, убирается последняя строка самого тяжёлого списка; `cut_lists` называет всё неполное.
 */
function fitToBudget(report: Row, maxChars: number, pendingWithoutSale: number): void {
  let trimmed = false;
  for (;;) {
    report.cut_lists = cutLists(report);
    report.notes = notes(report, trimmed, pendingWithoutSale);
    if (JSON.stringify(report).length <= maxChars) return;
    let heaviest: { parent: Row; key: string; size: number } | null = null;
    for (const path of TRIMMABLE_LISTS) {
      const [first = "", second] = path.split(".");
      const parent = second === undefined ? report : report[first];
      const key = second ?? first;
      if (!isRow(parent)) continue;
      const size = rows(parent[key]).length === 0 ? 0 : JSON.stringify(parent[key]).length;
      if (size > 0 && (heaviest === null || size > heaviest.size)) heaviest = { parent, key, size };
    }
    if (heaviest === null) return;
    heaviest.parent[heaviest.key] = rows(heaviest.parent[heaviest.key]).slice(0, -1);
    trimmed = true;
  }
}

/** Название доски: страна или направление, как в «Воронке поступления». */
const boardName = (board: string | null, direction: string | null): string =>
  board === null ? directionWord(direction) : studyCountryName(board, "ru") ?? staffDirectionLabel(board) ?? board;

/**
 * Этапы: строки базы (направление, страна, ключ этапа) складываются в колонки досок — у Китая нет «Новых», поэтому
 * разные ключи могут стоять в одной колонке. Порядок: направления как в CRM, потом доска, потом колонки доски.
 * Рядом — порядок колонок каждой доски, где есть дела: агент печатает колонки так же и видит пустые.
 */
function stageRows(value: unknown): { by_stage: Row[]; boards: Row[] } {
  const merged = new Map<string, { row: Row; order: readonly [number, string, number]; columns: string[] }>();
  for (const item of rows(value)) {
    const direction = text(item.direction);
    const country = text(item.country);
    const stage = text(item.stage);
    const board = boardOf(direction, country);
    const column = stage !== null && (ADMISSIONS_PIPELINE_STAGES as readonly string[]).includes(stage)
      ? columnFor(stage as AdmissionsPipelineStage, board) : null;
    const columnIndex = column === null ? pipelineStepsFor(board).length
      : pipelineStepsFor(board).findIndex((step) => step.key === column);
    const directionIndex = direction === null ? STAFF_DIRECTIONS.length : (STAFF_DIRECTIONS as readonly string[]).indexOf(direction);
    const key = `${direction ?? ""}|${board ?? ""}|${column ?? ""}`;
    const current = merged.get(key);
    if (current === undefined) {
      merged.set(key, {
        order: [directionIndex, board ?? "", columnIndex],
        columns: pipelineStepsFor(board).map((step) => step.label),
        row: {
          direction: directionWord(direction),
          board: boardName(board, direction),
          stage: column === null ? NO_STAGE : stageLabel(column, board) ?? NO_STAGE,
          cases: count(item.cases),
          stale: count(item.stale),
          in_stage_30_days_or_more: count(item.in_stage_30_days_or_more),
          max_days_in_stage: count(item.max_days_in_stage),
        },
      });
    } else {
      const { row } = current;
      row.cases = count(row.cases) + count(item.cases);
      row.stale = count(row.stale) + count(item.stale);
      row.in_stage_30_days_or_more = count(row.in_stage_30_days_or_more) + count(item.in_stage_30_days_or_more);
      row.max_days_in_stage = Math.max(count(row.max_days_in_stage), count(item.max_days_in_stage));
    }
  }
  const sorted = [...merged.values()]
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1].localeCompare(b.order[1]) || a.order[2] - b.order[2]);
  const boards = new Map<string, string[]>();
  for (const { row, columns } of sorted) if (!boards.has(String(row.board))) boards.set(String(row.board), columns);
  return { by_stage: sorted.map(({ row }) => row), boards: [...boards].map(([board, columns]) => ({ board, columns })) };
}

/** Исход закрытия словом вкладки «Завершённые»; без записанного исхода — так и сказано. */
const outcomeWord = (code: string | null): string =>
  (code === null || code === "unknown" ? "исход не записан" : caseCloseOutcome(code) ?? OTHER);

const movement = (value: unknown): unknown => isRow(value)
  ? { ...value, closed_by_outcome: byWord(value.closed_by_outcome, (code) => outcomeWord(code)) }
  : value;

/**
 * Ответ функции базы словами CRM, не длиннее `maxChars` символов JSON. Не объект — возвращается как есть (ошибку
 * разбирает вызывающий).
 */
export function presentAdmissionsReport(data: unknown, maxChars: number = AI_AGENT_LIMITS.toolOutputMaxChars): unknown {
  if (!isRow(data)) return data;
  const report: Row = { ...data };
  if (isRow(data.filters)) {
    const filters: Row = { ...data.filters };
    if ("direction" in filters) filters.direction = directionWord(filters.direction);
    if ("country" in filters) filters.country = countryWord(filters.country);
    if ("curator_name" in filters) filters.curator_name = personWord(filters.curator_name);
    report.filters = filters;
  }
  // Число ожидающих без продажи уходит в оговорку словами: в totals его принимали за тех, кто ждёт передачи.
  const totals: Row = isRow(data.totals) ? { ...data.totals } : {};
  const pendingWithoutSale = count(totals.pending_without_sale);
  delete totals.pending_without_sale;
  if (isRow(data.totals)) report.totals = totals;
  Object.assign(report, stageRows(data.by_stage));
  report.stale_cases = caseRows(data.stale_cases);
  report.without_next_step_items = caseRows(data.without_next_step_items);
  report.pending_items = caseRows(data.pending_items);
  report.closed_items = caseRows(data.closed_items).map((item) => ({ ...item, outcome: outcomeWord(text(item.outcome)) }));
  report.longest_in_stage = caseRows(data.longest_in_stage);
  if (isRow(data.documents)) {
    report.documents = {
      ...data.documents,
      waiting_items: caseRows(data.documents.waiting_items),
      correction_items: caseRows(data.documents.correction_items),
      missing_items: caseRows(data.documents.missing_items),
      without_list_items: caseRows(data.documents.without_list_items),
    };
  }
  if (isRow(data.deadlines)) {
    report.deadlines = {
      ...data.deadlines,
      overdue_items: caseRows(data.deadlines.overdue_items),
      upcoming_items: caseRows(data.deadlines.upcoming_items),
      passport_items: caseRows(data.deadlines.passport_items),
    };
  }
  if (isRow(data.applications)) {
    report.applications = {
      ...data.applications,
      by_status: byWord(data.applications.by_status, (code) => applicationStatus(code)),
      waiting_items: caseRows(data.applications.waiting_items),
      answers_in_period: caseRows(data.applications.answers_in_period).map((item) => ({ ...item, result: applicationStatus(text(item.result)) ?? OTHER })),
    };
  }
  if (isRow(data.visa_and_departure)) {
    report.visa_and_departure = {
      ...data.visa_and_departure,
      items: caseRows(data.visa_and_departure.items),
      arrived_items: caseRows(data.visa_and_departure.arrived_items),
    };
  }
  if (isRow(data.portal)) {
    report.portal = {
      ...data.portal,
      never_signed_in_items: caseRows(data.portal.never_signed_in_items),
      not_open_items: caseRows(data.portal.not_open_items),
      waiting_reply_items: caseRows(data.portal.waiting_reply_items),
    };
  }
  report.movement = movement(data.movement);
  report.previous_movement = movement(data.previous_movement);
  report.curators = rows(data.curators).map((curator) => ({
    ...curator,
    name: personWord(curator.name),
    by_direction: byWord(curator.by_direction, (code) => staffDirectionLabel(code) ?? (code === "unknown" ? NO_DIRECTION : null)),
  }));
  fitToBudget(report, maxChars, pendingWithoutSale);
  return report;
}
