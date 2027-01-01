// Таблица сверки «Аналитика» с экранами (см. ../director-reconciliation.mjs): одна строка — один инструмент и функции
// экранов, числа которых он обязан повторять. Функцию экрана зовёт сотрудник, а расчёт поверх неё берётся тот же, что у
// экрана (разбор ответа и сводка из src/lib). Новый инструмент (marketing_report, expenses_report, b2b_report) — новая
// строка здесь и, если нужно, выдуманные записи в seed.sql.
import { admissionsPipelineDirectionOfCountry, columnFor, stageLabel } from "../../../src/lib/admissions-pipeline-steps.ts";
import { parseSalesRegisterWorkspace } from "../../../src/lib/platform-sales-register-contract.ts";
import { parseSalesEvoRates } from "../../../src/lib/sales-evo-rate.ts";
import { salesExcelSummary } from "../../../src/lib/sales-excel-summary.ts";
import { resolveSalesStage } from "../../../src/lib/v3/sales-stage.ts";

const ORG = "d1ec0000-0000-4000-8000-000000000001";
const STAFF = { admin: "d1ec0000-0000-4000-8000-000000000101" };

// Периоды из плана: неделя, обычный месяц, месяц с продажами без даты и с отказом, период с переносом из amoCRM (16.10).
const PERIODS = [
  { key: "week", from: "2026-10-05", to: "2026-10-11" },
  { key: "month", from: "2026-11-01", to: "2026-11-30" },
  { key: "month_refusals", from: "2026-10-01", to: "2026-10-31" },
  { key: "carryover", from: "2026-09-01", to: "2026-10-31" },
];
const MONTHS = ["month", "month_refusals", "carryover"];

/** Вызов функции экрана под сотрудником: `screen("student_debts_v2", ORG)`; числа идут в SQL без кавычек. */
const screen = (name, ...args) => ({
  as: "admin",
  sql: `platform.${name}(${args.map((value) => (typeof value === "number" ? value : `'${value}'`)).join(", ")})`,
});
const months = ({ from, to }) => {
  const list = [];
  for (let day = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); day.toISOString().slice(0, 7) <= to.slice(0, 7);
    day.setUTCMonth(day.getUTCMonth() + 1)) list.push(day.toISOString().slice(0, 7));
  return list;
};
/** Функция экрана за каждый месяц периода: ключ «имя 2026-10». */
const perMonth = (key, name, period, ...rest) => Object.fromEntries(months(period).map((month) =>
  [`${key} ${month}`, screen(name, ORG, Number(month.slice(0, 4)), Number(month.slice(5)), ...rest)]));

/** Копейки экрана → строка суммы, как в ответах инструментов. */
const money = (minor) => (minor === null || minor === undefined ? null : (Number(minor) / 100).toFixed(2));
/** Суммы по ключу; неизвестная часть (null) делает неизвестным всё, как на экране. */
const sumBy = (items, key, value) => {
  const sums = new Map();
  for (const item of items) {
    const name = key(item);
    const amount = value(item);
    const before = sums.has(name) ? sums.get(name) : 0;
    sums.set(name, before === null || amount === null ? null : before + Number(amount));
  }
  return sums;
};
/** Только ненулевые: пустые строки менеджеров и валют ничего не говорят. */
const object = (map, format = (value) => value) =>
  Object.fromEntries([...map].filter(([, value]) => value !== 0).map(([key, value]) => [key, format(value)]));
const moneyByCurrency = (totals, pick) => object(sumBy(totals, (total) => total.currency, pick), money);

/** «Получено за месяц» по месяцам периода: те же строки, что у инструмента. */
const receivedRows = (data, period) => months(period).flatMap((month) => data[`received ${month}`].totals.map((total) =>
  ({ month, currency: total.currency, amount: money(total.received_minor), students: total.student_count })));
const byMonthAndCurrency = (rows) => [...rows].sort((a, b) => `${a.month} ${a.currency}`.localeCompare(`${b.month} ${b.currency}`));

/** «Отчёт продаж» по месяцам: чтение реестра, разбор и сводка — как у страницы и `salesSheetData`. */
function sheets(data, period) {
  const rates = parseSalesEvoRates(data.rates) ?? {};
  return months(period).map((month) => {
    const workspace = parseSalesRegisterWorkspace(data[`register ${month}`], ORG);
    if (workspace.hasMore) throw new Error(`${month}: записей больше страницы — seed.sql держите небольшим`);
    const names = new Map(workspace.managerOptions.map((option) => [option.key, option.name]));
    const summary = salesExcelSummary({
      rows: workspace.rows, rates, targets: workspace.targets, planMonth: `${month}-01`,
      // Как у страницы: имя из списка менеджеров, иначе подпись записи без лишних пробелов.
      managerName: (row) => names.get(row.managerKey) ?? row.managerLabel.trim().replace(/\s+/gu, " "),
    });
    return { month, workspace, summary };
  });
}

function salesNumbers(tool, data, period) {
  const pages = sheets(data, period);
  const managers = pages.flatMap((page) => page.summary.managers);
  const currencies = pages.flatMap((page) => page.summary.currencies);
  const table = tool.summary_table;
  const total = (pick) => [...sumBy(pages, () => "", pick).values()][0];
  const numbers = [
    ["договоры («Отчёт продаж», «Факт»)", tool.sales, total((page) => page.summary.total.fact)],
    ["договоры («Главная»)", tool.sales, data.count.sales],
    ["договоры («Маркетинг»)", tool.sales, data.marketing.sales.total],
    ["продажи без даты («Главная»)", tool.undated_records, data.count.undated],
    ["отказы («Отчёт продаж»)", tool.refused, total((page) => page.workspace.withdrawn.count)],
    ["получено за месяц", byMonthAndCurrency(tool.received), byMonthAndCurrency(receivedRows(data, period))],
    ["факт по менеджерам",
      object(new Map(table.managers.map((line) => [line.manager, line.fact]))),
      object(sumBy(managers, (line) => line.name, (line) => line.fact))],
    ["поступления по менеджерам, KGS",
      object(new Map(table.managers.map((line) => [line.manager, line.received_kgs === null ? null : Number(line.received_kgs)]))),
      object(sumBy(managers, (line) => line.name, (line) => line.receivedKgsMinor), (minor) => (minor === null ? null : minor / 100))],
    ["поступления по валютам",
      Object.fromEntries(table.received_by_currency.map((line) => [line.currency, line.amount])),
      moneyByCurrency(currencies, (line) => line.minor)],
    ["всего поступлений, KGS", table.received_total_kgs, money(total((page) => page.summary.totalKgsMinor))],
    ["план и факт по месяцам",
      Object.fromEntries(tool.plan.map((line) => [line.month, { sales: line.sales, plan: line.plan }])),
      Object.fromEntries(pages.map((page) => [page.month, { sales: page.summary.total.fact, plan: page.summary.total.plan }]))],
  ];
  // План менеджеров «Отчёт продаж» показывает по одному месяцу, инструмент — тоже только за один.
  if (pages.length === 1) {
    numbers.push(["план менеджеров",
      object(new Map(table.managers.filter((line) => line.plan !== null).map((line) => [line.manager, line.plan]))),
      object(new Map(managers.filter((line) => line.plan !== null).map((line) => [line.name, line.plan])))]);
  }
  return numbers;
}

/** Открытые лиды, что сейчас на доске «Продажи»: её постраничное чтение (id — для отметок передачи и теста). */
const BOARD_PAGES = "platform.staff_sales_lead_pages_v1(100, 40)"; // как у доски: PAGE_SIZE и MAX_LEAD_PAGES
const BOARD_LEADS = `(SELECT coalesce(array_agg((r ->> 'lead_id')::uuid), '{}') FROM jsonb_array_elements(${BOARD_PAGES} -> 'rows') AS r)`;
const todayInBishkek = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek" }).format(new Date());

/** Колонка доски поступления, в которой экран рисует карточку дела. */
const boardColumn = (row) => {
  const board = admissionsPipelineDirectionOfCountry(row.target_country);
  return stageLabel(columnFor(row.pipeline_stage, board), board);
};
const pairs = (list) => list.map((item) => item.join(" ")).sort();

export const ROWS = [
  {
    // «Отчёт продаж» (чтение, разбор и сводка экрана), «Главная», «Маркетинг», «Получено за месяц».
    id: "sales_report",
    tool: "sales_report",
    periods: MONTHS,
    args: (period) => ({ from_month: months(period)[0], to_month: months(period).at(-1) }),
    screen: (period) => ({
      ...perMonth("register", "read_sales_register_v6", period),
      ...perMonth("received", "reports_month_received_v1", period),
      rates: screen("staff_sales_fx_rates_v1", ORG),
      count: screen("staff_sales_count_v1", ORG, period.from, period.to),
      marketing: screen("marketing_overview_v1", period.from, period.to),
    }),
    numbers: salesNumbers,
  },
  {
    // Неделя: договоры по дате продажи — как «Главная» и «Маркетинг» за те же дни.
    id: "sales_report за неделю",
    tool: "sales_report",
    periods: ["week"],
    args: ({ from, to }) => ({ from_month: from.slice(0, 7), signed_from: from, signed_to: to }),
    screen: ({ from, to }) => ({
      count: screen("staff_sales_count_v1", ORG, from, to),
      marketing: screen("marketing_overview_v1", from, to),
    }),
    numbers: (tool, data) => [
      ["договоры за неделю («Главная»)", tool.sales, data.count.sales],
      ["договоры за неделю («Маркетинг»)", tool.sales, data.marketing.sales.total],
    ],
  },
  {
    id: "funnel_stats",
    tool: "funnel_stats",
    args: ({ from, to }) => ({ from, to }),
    screen: ({ from, to }) => ({ marketing: screen("marketing_overview_v1", from, to) }),
    // «Маркетинг» считает и карточки, которые завела телефония: это cohort.with_calls.
    numbers: (tool, { marketing }) => [
      ["новые лиды («Маркетинг»)", tool.cohort.with_calls.leads, marketing.cohort.total],
      ["квалифицированы («Маркетинг»)", tool.cohort.with_calls.qualified, marketing.cohort.totals.qualified],
      ["переданы куратору («Маркетинг»)", tool.cohort.with_calls.handed, marketing.cohort.totals.handed_off],
    ],
  },
  {
    // Доска «Продажи» сейчас: «открытые без переданных и тестовых», как обещает правило инструмента.
    id: "funnel_stats open_now",
    tool: "funnel_stats",
    periods: ["month"], // состояние на сейчас
    args: ({ from, to }) => ({ from, to }),
    screen: () => ({
      board: { as: "admin", sql: BOARD_PAGES },
      handoffs: { as: "admin", sql: `platform.staff_sales_handoff_facts('${ORG}', ${BOARD_LEADS})` },
      tests: { as: "admin", sql: `platform.staff_lead_test_flags_v1('${ORG}', ${BOARD_LEADS})` },
    }),
    numbers: (tool, { board, handoffs, tests }) => {
      if (board.truncated) throw new Error("доска обрезала список — seed.sql держите небольшим");
      const handed = new Set(handoffs.leads.filter((lead) => lead.completed).map((lead) => lead.lead_id));
      const test = new Set(tests.test_lead_ids);
      // «Переданы» — колонку считает то же правило, что у доски; тестовые лиды доска показывает с меткой «Тест».
      const open = board.rows.filter((row) => !test.has(row.lead_id) && resolveSalesStage({
        lifecycleState: row.lifecycle_state, stageKey: row.stage_key, handedOff: handed.has(row.lead_id) }) !== "handed_off");
      const today = todayInBishkek();
      const count = (keep) => open.filter(keep).length;
      return [
        ["открытые лиды на доске «Продажи»", tool.open_now.total, open.length],
        ["без ответственного", tool.open_now.unassigned, count((row) => row.current_owner_membership_id === null)],
        // «Неразобранное» инструмента — это новые лиды без ответственного, на доске у них этап «new».
        ["по этапам доски",
          object(sumBy(tool.open_now.by_stage, (line) => (line.stage === "unsorted" ? "new" : line.stage), (line) => line.count)),
          object(sumBy(open, (row) => row.stage_key, () => 1))],
        ["шаг просрочен", tool.open_now.overdue_step, count((row) => row.next_action_due_date !== null && row.next_action_due_date < today)],
        ["шаг на сегодня", tool.open_now.due_today, count((row) => row.next_action_due_date === today)],
        ["без следующего шага", tool.open_now.no_step, count((row) => row.next_action_due_date === null)],
      ];
    },
  },
  {
    id: "sales_activity",
    tool: "sales_activity",
    args: ({ from, to }) => ({ from, to }),
    screen: ({ from, to }) => ({
      waiting: screen("staff_waiting_chats_v1", ORG),
      calls: screen("telephony_report_v1", ORG, from, to),
    }),
    numbers: (tool, { waiting, calls }) => {
      // Продажи видят «Ждут» по своим чатам (раздел sales); чаты студентов — у кураторов, их в инструменте нет.
      const chats = waiting.chats.filter((chat) => chat.section === "sales");
      return [
        ["ждут ответа («Сегодня» → «Ждут», продажи)", tool.waiting_chats.total, chats.length],
        ["ждут ответа по менеджерам",
          Object.fromEntries(tool.waiting_chats.by_owner.map((line) => [line.owner, line.count])),
          object(sumBy(chats, (chat) => chat.owner_display_name ?? "Без ответственного", () => 1))],
        ["звонки отдела («Звонки»)", tool.calls.team, calls.team],
        ["звонки по менеджерам («Звонки»)", tool.calls.managers, calls.managers],
        ["звонки без менеджера («Звонки»)", tool.calls.unassigned, calls.unassigned],
        ["пропущенные без перезвона («Звонки»)",
          tool.calls.missed_without_callback.map((call) => call.lead_id).sort(), calls.missedList.map((call) => call.leadId).sort()],
      ];
    },
  },
  {
    id: "student_debts",
    tool: "student_debts",
    periods: ["month"], // долги — на сейчас, период не меняет их
    args: () => ({ limit: 20 }),
    screen: () => ({ debts: screen("student_debts_v2", ORG) }),
    numbers: (tool, { debts }) => [
      ["студентов с долгом («Долги студентов»)", tool.students_with_debt, debts.row_count],
      ["долги по валютам",
        Object.fromEntries(tool.totals.map((line) => [line.currency, [line.students, line.cost, line.paid, line.debt]])),
        Object.fromEntries(debts.totals.map((line) =>
          [line.currency, [line.row_count, money(line.cost_minor), money(line.paid_minor), money(line.debt_minor)]]))],
      ["крупнейший долг в каждой валюте",
        Object.fromEntries(tool.totals.map((line) => [line.currency,
          tool.largest.filter((item) => item.currency === line.currency).map((item) => item.debt)[0]])),
        Object.fromEntries(debts.totals.map((line) => [line.currency,
          money(Math.max(...debts.rows.filter((row) => row.currency === line.currency).map((row) => row.debt_minor)))]))],
    ],
  },
  {
    // Доска «Воронка поступления» и раздел «Сроки»: то, что в отчёте ОЗО стоит на этих экранах.
    id: "admissions_report",
    tool: "admissions_report",
    periods: ["month"], // состояние дел — на сейчас
    args: () => ({ limit: 15, deadline_days: 14 }),
    screen: () => ({
      board: screen("staff_admissions_pipeline_board_v1"),
      deadlines: {
        as: "admin",
        sql: "(SELECT coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) FROM platform.admissions_deadline_page_v1(101) d)",
      },
    }),
    numbers: (tool, { board, deadlines }) => {
      const today = tool.today;
      const until = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
      return [
        // Убранных с доски дел на ней нет; инструмент считает их в итогах отдельно.
        ["дела на доске", tool.totals.active_cases - (tool.totals.hidden_from_board ?? 0), board.rows.length],
        ["дела по колонкам доски",
          object(sumBy(tool.by_stage, (line) => line.stage, (line) => line.cases)),
          object(sumBy(board.rows, boardColumn, () => 1))],
        ["ждут ответа в чате портала", tool.totals.waiting_for_staff_reply_in_portal_chat,
          board.rows.filter((row) => row.needs_reply).length],
        ["дела с просроченными задачами", tool.totals.with_overdue_tasks, board.rows.filter((row) => row.overdue).length],
        ["сроки подачи заявок («Сроки»)",
          pairs([...tool.deadlines.overdue_items, ...tool.deadlines.upcoming_items]
            .filter((item) => item.kind === "подача заявки").map((item) => [item.case_id, item.due_on])),
          pairs(deadlines.filter((item) => item.deadline_kind === "application" && item.deadline <= until)
            .map((item) => [item.student_case_id, item.deadline]))],
      ];
    },
  },
  {
    id: "payments_summary",
    tool: "payments_summary",
    periods: MONTHS,
    args: ({ from, to }) => ({ from, to }),
    screen: (period) => perMonth("received", "reports_month_received_v1", period),
    numbers: (tool, data, period) => [
      ["получено за период («Получено за месяц»)", tool.received_in_period.net_by_currency,
        moneyByCurrency(receivedRows(data, period).map((row) => ({ ...row, minor: Number(row.amount) * 100 })), (row) => row.minor)],
    ],
    known: {
      "получено за период («Получено за месяц»)": "инструмент считает только платежи по делам, экран — ещё оплаты из "
        + "«Отчёта продаж»; по правилам агент берёт «получено» из sales_report, payments_summary — только просрочки",
    },
  },
];

export const TABLE = { organizationId: ORG, staff: STAFF, periods: PERIODS, rows: ROWS };
