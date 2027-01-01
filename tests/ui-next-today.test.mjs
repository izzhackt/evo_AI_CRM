// «Сегодня» (`/main`; по людям — решение владельца 27.12.2026) и «Заявки» (`/requests`) нового вида.
// Проверяется то, что обещано: сотрудник видит свой список, руководитель и администратор — списки своих людей; число — ровно столько
// строк, а неизвестное число — «—»; данные, права, request_id и действия «Заявок» те же; экраны собраны короткими файлами.
// Разметку дают НАСТОЯЩИЕ страницы и компоненты с синтетическими данными (tests/e2e/today-static-render.cjs и
// requests-static-render.cjs, отдельные node-процессы). Взаимодействия в браузере — tests/e2e/ui-next-today-client.cjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const spawnPages = (script, flag) => JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL(`./e2e/${script}`, import.meta.url)), flag],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
));

const nextRequests = new Map(spawnPages("requests-static-render.cjs", "--next-json").map((surface) => [surface.name, surface.html]));
// `--next-props` настоящей страницы «Заявок» бросает, если свойства `RequestsNextLazy` не сериализуются (`assertFlightProps`).
const requestsNextPropsChecked = Object.keys(JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("./e2e/requests-static-render.cjs", import.meta.url)), "--next-props"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }))).length === 3;

const count = (html, pattern) => [...html.matchAll(pattern)].length;
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/&#x27;/gu, "'").replace(/\s+/gu, " ").trim();

const decode = (value) => value.replace(/&quot;/gu, '"').replace(/&#x27;/gu, "'").replace(/&gt;/gu, ">").replace(/&lt;/gu, "<").replace(/&amp;/gu, "&");
/** Значение атрибута открывающего тега; null — атрибута нет. */
const attr = (open, name) => { const found = new RegExp(`\\s${name}="([^"]*)"`, "u").exec(open); return found && decode(found[1]); };
/** Элементы одного тега (без вложенных таких же): открывающий тег, содержимое и текст. */
const elements = (html, tag) => [...html.matchAll(new RegExp(`(<${tag}(?:\\s[^>]*)?>)([\\s\\S]*?)</${tag}>`, "gu"))].map(([, open, inner]) => ({ open, inner, text: text(inner) }));

/** Что на «Сегодня» видит человек: вкладки, числа, строки списка, предупреждения и пустое место — из настоящей разметки. */
function readToday(html) {
  const table = /<table\s[\s\S]*?<\/table>/u.exec(html)?.[0] ?? "";
  const columns = elements(table, "th").map((cell) => cell.text);
  const empty = /<div [^>]*data-testid="queue-empty"[\s\S]*?<\/main>/u.exec(html)?.[0] ?? null;
  return {
    tabs: elements(html, "nav").filter(({ open }) => attr(open, "data-testid") === "queue-view-tabs").map(({ open, inner }) => ({
      label: attr(open, "aria-label"),
      tabs: elements(inner, "a").map((link) => {
        const [, name, number] = /^([^<]*)(?:<span[^>]*>(\d+)<\/span>)?/u.exec(link.inner);
        return { name, count: number === undefined ? null : Number(number), title: attr(link.open, "title"), href: attr(link.open, "href"), current: attr(link.open, "aria-current") === "page" };
      }),
    })),
    numbers: Object.fromEntries(elements(html, "li").filter(({ open }) => attr(open, "data-today-number")).map(({ open, inner }) => {
      const [, , value] = /<span(?: class="([^"]*)")?>([^<>]*)<\/span>(?:<\/span>)*<\/(?:button|div)>$/u.exec(inner);
      // Красное в клетке — число или значок: оно значит «есть просроченное», поэтому у нуля и «—» его не должно быть нигде.
      return [attr(open, "data-today-number"), { value, button: inner.startsWith("<button"), pressed: attr(inner.slice(0, inner.indexOf(">") + 1), "aria-pressed") === "true", red: /\b(?:text-danger|bg-danger-weak)\b/u.test(inner) }];
    })),
    columns,
    rows: elements(table, "tr").filter(({ open }) => attr(open, "data-queue-row")).map(({ open, inner }) => {
      const cells = elements(inner, "td").map((cell) => cell.text);
      const link = elements(inner, "a").find((entry) => attr(entry.open, "data-queue-open") !== null);
      const assign = elements(inner, "a").find((entry) => attr(entry.open, "data-today-assign") !== null);
      return {
        key: attr(open, "data-queue-row"), source: attr(open, "data-today-source"), name: link.text, href: attr(link.open, "href"),
        // «Срок» — без кнопок строки: они стоят в той же ячейке.
        cells: Object.fromEntries(columns.map((column, index) => [column, column === "Срок" ? elements(inner, "time")[0]?.text ?? "" : cells[index]])),
        assign: assign ? { label: attr(assign.open, "aria-label"), href: attr(assign.open, "href") } : null,
      };
    }),
    more: Number(/<button [^>]*data-today-more[^>]*>\D*(\d+)<\/button>/u.exec(html)?.[1] ?? 0),
    notices: elements(html, "p").filter(({ open }) => attr(open, "data-today-notice")).map(({ open, text: words }) => ({ kind: attr(open, "data-today-notice"), source: attr(open, "data-today-source"), words })),
    empty: empty === null ? null : { words: text(empty), links: elements(empty, "a").map((link) => attr(link.open, "href")) },
  };
}

/** Страницы «Сегодня» по сценариям стенда: разметка, она же глазами человека, она же с открытой группой и свойства настоящей страницы. */
const today = new Map(spawnPages("today-static-render.cjs", "--page-json").map(({ name, html, groups, props }) => [name, {
  html, props, view: readToday(html), groups: Object.fromEntries(Object.entries(groups).map(([band, page]) => [band, readToday(page)])),
}]));
const viewOf = (name) => today.get(name).view;
const keysOf = ({ rows }) => rows.map((row) => row.key);
const valuesOf = ({ numbers }) => Object.fromEntries(Object.entries(numbers).map(([band, { value }]) => [band, value]));
const bandsWhere = ({ numbers }, is) => Object.keys(numbers).filter((band) => is(numbers[band]));
const tabsOf = ({ tabs }, row = 0) => tabs[row].tabs.map(({ name, count: number }) => [name, number]);
const currentOf = ({ tabs }) => tabs.map((row) => row.tabs.filter((tab) => tab.current).map((tab) => tab.name).join());
/** Записи стенда: номер — последние цифры id. */
const caseNo = (n) => `dddddddd-2222-4222-8222-${String(n).padStart(12, "0")}`;
const leadNo = (n) => `ffffffff-3333-4333-8333-${String(n).padStart(12, "0")}`;

const NEW_FILES = [
  "src/components/staff/today-next/TodayNext.tsx", "src/components/staff/today-next/TodayDashboard.tsx", "src/components/staff/today-next/TodayTabs.tsx",
  "src/components/staff/today-next/TodayNumbers.tsx", "src/components/staff/today-next/TodayTable.tsx", "src/components/staff/today-next/TodayLine.tsx",
  "src/components/staff/today-next/TodayLineActions.tsx", "src/components/staff/today-next/useTodayView.ts", "src/components/staff/today-next/useTodayAddress.ts",
  "src/components/staff/requests-next/RequestsNextView.tsx", "src/components/staff/requests-next/RequestsNextTable.tsx",
  "src/components/staff/requests-next/RequestSheetBody.tsx", "src/components/staff/requests-next/requests-next-rows.tsx",
  "src/components/staff/requests-next/RequestsNextEmpty.tsx",
  "src/components/staff/today-next/TodayNextPage.tsx", "src/components/staff/today-next/TodayNextLazy.tsx",
  "src/components/staff/requests-next/RequestsNextPage.tsx", "src/components/staff/requests-next/RequestsNextLazy.tsx",
  "src/components/staff/today-next/TodaySales.tsx", "src/components/staff/today-next/TodaySalesFunnel.tsx",
  "src/components/staff/today-next/TodaySalesSources.tsx", "src/components/staff/today-next/TodaySalesLeads.tsx",
  "src/components/staff/today-next/TodaySalesSlot.tsx", "src/components/staff/today-next/TodayViewLink.tsx",
];

/* ---------------------------------------------------------------- один вид у каждой роли */

test("«Сегодня»: каждая роль получает страницу с числами; заголовок один, id и ключи строк не повторяются", () => {
  for (const [name, { html, view, groups, props }] of today) {
    assert.equal(count(html, /data-testid="v3-operational-dashboard"/gu), 1, name);
    assert.equal(count(html, /<h1[ >]/gu), 1, `${name}: один h1`);
    assert.ok(props.board.bands.length >= 3);
    assert.deepEqual(Object.keys(view.numbers), props.board.bands, `${name}: число у каждой группы роли`);
    assert.ok(count(html, /<table[ >]/gu) === (view.empty ? 0 : 1), `${name}: один список или честная пустота на его месте`);
    const ids = [...html.matchAll(/\sid="([^"]+)"/gu)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length, `${name}: id`);
    for (const page of [view, ...Object.values(groups)]) assert.equal(new Set(keysOf(page)).size, page.rows.length, `${name}: ключи строк`);
  }
});

test("«Заявки»: новый вид у каждой роли (#1327): продажи, просмотр роли, администратор", () => {
  for (const name of ["next-sales-cookie", "next-preview", "next-off"]) {
    assert.match(nextRequests.get(name), /data-slot="data-table"|data-testid="requests-empty"|data-testid="v3-requests"/u, `${name}: новый вид`);
    assert.doesNotMatch(nextRequests.get(name), /data-queue-row=/u, `${name}: строк прежнего вида нет`);
  }
  for (const name of ["next-waiting", "next-populated", "next-empty", "next-error", "next-invalid", "next-calls-dial"]) {
    const html = nextRequests.get(name);
    assert.match(html, /data-testid="v3-requests"/u, name);
    assert.doesNotMatch(html, /data-queue-row=/u, `${name}: строки прежнего вида`);
    assert.doesNotMatch(html, /data-testid="requests-detail-panel"/u, `${name}: панель открывается нажатием, а не выводится в странице`);
  }
  for (const name of ["next-waiting", "next-populated", "next-empty", "next-calls-dial"]) assert.match(nextRequests.get(name), /data-slot="data-table"/u, name);
});

/* ---------------------------------------------------------------- «Заявки»: те же данные, действия и request_id */

test("«Заявки»: строки, источники, вкладки и «Взять себе» в новом виде (те же лиды и request_id)", () => {
  const next = nextRequests.get("next-populated");
  const nextTable = next.slice(next.indexOf("<tbody"), next.indexOf("</tbody>"));
  assert.equal(count(nextTable, /<tr[ >]/gu), 9, "та же 9 строк");
  // «Взять себе»: у лидов request_id свой (в таблице и в списке карточек для телефона — по экземпляру на каждый).
  const pairs = (html) => [...new Set([...html.matchAll(/name="lead_id" value="([^"]+)"\/><input type="hidden" name="expected_version" value="([^"]+)"\/><input type="hidden" name="request_id" value="([^"]+)"/gu)].map((match) => match.slice(1).join("|")))].sort();
  assert.ok(pairs(next).length >= 2, "в данных есть не взятые лиды");
  // Состояния разбора словами, как раньше.
  for (const word of ["Взять себе", "ждёт решения", "Передан в поступление", "отклонена", "открыта", "обработана"]) assert.match(text(next), new RegExp(word, "u"), word);
});

test("«Заявки»: число красных кнопок одно («Добавить лида»), заголовок один, таблица и карточки телефона размечены", () => {
  const html = nextRequests.get("next-populated");
  const page = html.slice(html.lastIndexOf("<main", html.indexOf('data-testid="v3-requests"')), html.indexOf("</main>", html.indexOf('data-testid="v3-requests"')));
  assert.equal(count(page, /<h1[ >]/gu), 1);
  assert.equal(count(page, /bg-primary/gu) <= 1, true, "сплошной красный — только главное действие");
  assert.match(page, /Добавить лида/u);
  assert.match(page, /data-slot="data-table-cards"/u);
  assert.match(page, /role="region" aria-label="Заявки"/u);
  assert.match(page, /aria-label="Состояние"/u);
  assert.match(page, /placeholder="Найти на странице"/u);
});

test("«Заявки»: пустая очередь, сбой чтения и неверная ссылка говорят прежними словами; пояснение «Что сюда приходит» ушло за «?»", () => {
  const empty = text(nextRequests.get("next-empty"));
  assert.match(empty, /Новых заявок нет/u);
  assert.match(empty, /Последняя пришла вчера в 19:05\./u);
  assert.match(empty, /Показать все/u);
  assert.doesNotMatch(empty, /Сюда приходят/u, "пояснение не стоит на экране");
  const page = read("src/app/(staff)/requests/page.tsx");
  assert.match(page, /requestEmptyWhat\(read\.queue, selection\.source\)/u, "и теперь живёт в справке шапки");
  const error = nextRequests.get("next-error");
  assert.match(error, /role="alert"/u);
  assert.match(text(error), /Заявки не загрузились\. Список и числа сейчас неизвестны\./u, "ошибка остаётся на виду");
  assert.match(text(error), /Повторить/u);
  assert.match(text(nextRequests.get("next-invalid")), /Эта ссылка на очередь заявок неверна\./u);
});

test("«Заявки»: звонки — исход последнего звонка и «Позвонить» остаются в строке", () => {
  const html = nextRequests.get("next-calls-dial");
  assert.equal(count(html, /data-testid="requests-call-outcome"/gu) >= 2, true);
  assert.match(text(html), /Пропущен/u);
  assert.match(text(html), /Ответил Нурлан Демо/u);
  assert.match(html, /aria-describedby="[^"]*"/u);
});

/* ---------------------------------------------------------------- «Сегодня»: чей день (27.12.2026) */

test("«Сегодня» сотрудника: свой список, вкладок с людьми нет", () => {
  const view = viewOf("employee");
  assert.deepEqual(view.tabs, []);
  // Шаг лида с прошедшим сроком стоит в «Сегодня»: «просрочено» бывает только у задачи (16.12).
  assert.deepEqual(valuesOf(view), { overdue: "0", today: "2", calls: "3", waiting: "34", no_step: "1", upcoming: "0" });
  // Своё и ничьи заявки; строк руководителя и второго продажника нет.
  const foreign = [1, 2, 3, 4, 35].map((n) => `lead:${leadNo(n)}`);
  const mine = today.get("employee").props.board;
  assert.deepEqual(mine.departments, []);
  assert.equal(mine.own.rows.some((row) => foreign.includes(row.key)), false);
  assert.deepEqual(view.rows[0].cells, { Клиент: "Сезим Условнова", "Что сделать": "Позвонить после вебинара", Этап: "Лид квалифицирован", Срок: "25.09" });
});

test("«Сегодня» руководителя продаж: один ряд вкладок — люди отдела, за ними ничьи заявки и свой список", () => {
  const view = viewOf("head-sales");
  assert.equal(view.tabs.length, 1);
  assert.deepEqual(tabsOf(view), [["Весь отдел", 47], ["Динара О.", 0], ["Марат П.", 5], ["Эсен Н.", 0], ["Без ответственного", 35], ["Мой список", 7]]);
  assert.equal(view.tabs[0].tabs[2].title, "Марат Примеров", "имя целиком — в подсказке");
  assert.deepEqual(currentOf(view), ["Весь отдел"]);
  // Открыт человек: его строки, отмечена его вкладка.
  const person = viewOf("head-sales-person");
  assert.deepEqual(currentOf(person), ["Марат П."]);
  assert.equal(person.rows.length, 5);
});

test("«Сегодня» руководителя ОЗО: кураторы и дела без куратора; лидов, заявок и перезвонов продаж нет", () => {
  const view = viewOf("head-admissions");
  assert.equal(view.tabs.length, 1);
  assert.deepEqual(tabsOf(view), [["Весь отдел", 18], ["Бекболот П.", 7], ["Салтанат Н.", 0], ["Без куратора", 2], ["Мой список", 9]]);
  const rows = Object.values(today.get("head-admissions").groups).flatMap((page) => page.rows);
  assert.equal(rows.length, 18);
  assert.equal(rows.some((row) => row.source === "leads" || row.source === "requests"), false);
  assert.equal("calls" in view.numbers, false);
  // Дело, которое ждёт, пока куратор его примет, видно и руководителю.
  assert.equal(rows.find((row) => row.key === `student:${caseNo(11)}`)?.cells.Сотрудник, "Бекболот П.");
});

test("«Сегодня» администратора: отделы без чисел и свой список, общей вкладки нет; открыт первый отдел, его люди — вторым рядом", () => {
  const start = viewOf("admin");
  assert.equal(start.tabs.length, 2);
  assert.deepEqual(tabsOf(start), [["Продажи", null], ["ОЗО", null], ["Рабочие задачи", null], ["Мой список", null]]);
  assert.deepEqual(tabsOf(start, 1), [["Весь отдел", 40], ["Динара О.", 0], ["Марат П.", 5], ["Эсен Н.", 0], ["Без ответственного", 35]]);
  assert.deepEqual(currentOf(start), ["Продажи", "Весь отдел"]);
  assert.deepEqual(viewOf("admin-sales"), start, "вкладка «Продажи» открывает то же, с чего страница начинается");
  assert.deepEqual(currentOf(viewOf("admin-person")), ["Продажи", "Марат П."]);
  // В «Продажах» только продажи: студентов, рабочих задач остальных и своих строк администратора в них нет.
  const rows = Object.values(today.get("admin").groups).flatMap((page) => page.rows);
  assert.deepEqual([...new Set(rows.filter((row) => !row.assign).map((row) => row.cells.Сотрудник))], ["Марат П."]);
  assert.ok(rows.every((row) => !row.assign || row.source === "requests"), "а ничьи — только заявки");
});

test("в отделе стоят все его сотрудники, даже без единого дела; второго администратора и чужих в нём нет", () => {
  const names = (name, row = 0) => viewOf(name).tabs[row].tabs.map((tab) => tab.name);
  // Эсен и Салтанат — новенькие без лидов, студентов и задач; Азиз — администратор, лид и студента назначить можно и ему.
  assert.deepEqual(names("head-sales").filter((name) => name.endsWith(".")), ["Динара О.", "Марат П.", "Эсен Н."]);
  assert.deepEqual(names("head-admissions").filter((name) => name.endsWith(".")), ["Бекболот П.", "Салтанат Н."]);
  assert.deepEqual(names("admin-sales", 1).filter((name) => name.endsWith(".")), ["Динара О.", "Марат П.", "Эсен Н."]);
  // Список сотрудников не прочитался: в отделе все, чью работу отдал сервер. Новенького не видно, зато ничья задача не пропала.
  assert.deepEqual(tabsOf(viewOf("head-sales-unlisted")), [["Весь отдел", 48], ["Динара О.", 0], ["Марат П.", 5], ["Улан Ч.", 1], ["Без ответственного", 35], ["Мой список", 7]]);
});

test("список сотрудника у руководителя — те же строки и числа, что на его собственной странице", () => {
  // Куратор: страница помещается целиком, поэтому сравнивается то, что видно.
  const own = viewOf("curator");
  const shown = viewOf("head-admissions-person");
  assert.ok(own.rows.length > 0 && own.more === 0);
  assert.deepEqual(shown.rows.map((row) => row.cells), own.rows.map((row) => row.cells));
  assert.deepEqual(valuesOf(shown), valuesOf(own));
  // Продажник: ничьи заявки стоят в его списке, а у руководителя — отдельной вкладкой; остальное совпадает.
  const mine = today.get("employee").props.board.own;
  const hers = today.get("head-sales").props.board.departments[0].lists.find((list) => list.name === "Марат Примеров");
  assert.ok(hers.rows.length > 0);
  assert.deepEqual(hers.rows.map((row) => row.key), mine.rows.filter((row) => row.source !== "requests").map((row) => row.key));
});

/* ---------------------------------------------------------------- «Сегодня»: числа и строки */

test("число — ровно столько строк у группы; нажатое число оставляет в списке только её", () => {
  for (const name of ["employee", "curator", "head-sales", "head-admissions", "admin"]) {
    const { view, groups, props } = today.get(name);
    const bandOf = new Map([...props.board.departments.flatMap((department) => department.lists), props.board.own].flatMap((list) => list.rows.map((row) => [row.key, row.band])));
    assert.deepEqual(Object.keys(groups), Object.keys(view.numbers), name);
    for (const [band, page] of Object.entries(groups)) {
      const { value } = view.numbers[band];
      assert.deepEqual(valuesOf(page), valuesOf(view), `${name}: сами числа от нажатия не меняются`);
      if (value === "0") {
        assert.deepEqual([keysOf(page), bandsWhere(page, (number) => number.pressed)], [keysOf(view), []], `${name}: ${band} пуста — открыто всё`);
        continue;
      }
      assert.equal(page.rows.length + page.more, Number(value), `${name}: ${band}`);
      assert.deepEqual(bandsWhere(page, (number) => number.pressed), [band], `${name}: нажато одно число`);
      assert.ok(page.rows.every((row) => bandOf.get(row.key) === band), `${name}: в списке только ${band}`);
    }
    assert.equal(view.rows.length + view.more, Object.values(valuesOf(view)).reduce((sum, value) => sum + Number(value), 0), `${name}: без нажатого числа — всё сразу`);
  }
});

test("открытая группа остаётся в адресах вкладок, а у имён стоит её число: видно, у кого сколько", () => {
  const { overdue, today: due } = today.get("head-sales").groups;
  assert.deepEqual(tabsOf(due), [["Весь отдел", 5], ["Динара О.", 0], ["Марат П.", 2], ["Эсен Н.", 0], ["Без ответственного", 0], ["Мой список", 3]]);
  const groupsIn = (view) => new Set(view.tabs[0].tabs.map(({ href }) => new URLSearchParams(new URL(href, "https://crm.test").hash.slice(1)).get("group")));
  assert.deepEqual(groupsIn(overdue), new Set(["overdue"]));
  // У Марата в «Ждут» никого: открыты все его строки, а выбранная группа помнится — у следующего она откроется снова.
  const none = viewOf("head-sales-person-waiting");
  assert.deepEqual([none.rows.length, bandsWhere(none, (number) => number.pressed), groupsIn(none)], [5, [], new Set(["waiting"])]);
  assert.deepEqual(tabsOf(none).filter(([, number]) => number > 0), [["Весь отдел", 34], ["Без ответственного", 34]]);
});

test("ноль — не кнопка; красное — только непустое «Просрочено»", () => {
  for (const [name, { view }] of today) {
    assert.deepEqual(bandsWhere(view, (number) => !number.button), bandsWhere(view, (number) => number.value === "0"), `${name}: не нажимается только ноль`);
    assert.deepEqual(bandsWhere(view, (number) => number.red), /^[1-9]/u.test(view.numbers.overdue.value) ? ["overdue"] : [], `${name}: красное`);
  }
  assert.equal(viewOf("curator").numbers.overdue.red, true);
  assert.equal(viewOf("empty").numbers.overdue.red, false);
});

test("неполное чтение: «—» вместо числа у зависящих от него групп, предупреждение и ссылка — на виду", () => {
  const partial = viewOf("partial");
  assert.deepEqual(valuesOf(partial), { overdue: "1", today: "1", waiting: "—", no_step: "—", upcoming: "0" });
  assert.deepEqual(partial.notices.map(({ kind, source }) => [kind, source]), [["partial", "handoffs"], ["error", "chats"]]);
  assert.match(today.get("partial").html, /<div role="alert"[^>]*data-testid="today-notices"/u);
  assert.ok(partial.rows.length > 0, "прочитанное видно");
  // Руководителю доска отдана не целиком: чисел нет ни над списком, ни у имён, и смотреть всё зовут на всю доску, а не на свои лиды.
  const head = today.get("head-partial");
  // «Просрочено» — только задачи: их прочитано всё, поэтому это число известно.
  assert.deepEqual(valuesOf(head.view), { overdue: "1", today: "—", calls: "—", waiting: "—", no_step: "—", upcoming: "—" });
  assert.ok(tabsOf(head.view).every(([, number]) => number === null));
  assert.match(head.html, /href="\/pipeline\?assignment=all"/u);
});

test("строка ведёт на свою запись; «Назначить» — только у ничьих строк и называет, кому назначают", () => {
  const { groups, view } = today.get("head-sales");
  const rows = [...view.rows, ...Object.values(groups).flatMap((page) => page.rows)];
  assert.ok(rows.some((row) => row.assign) && rows.some((row) => !row.assign));
  for (const row of rows) {
    assert.equal(row.assign !== null, row.source === "requests", row.name);
    assert.ok(row.href.includes(row.key.split(":")[1]), `${row.name}: ${row.href}`);
  }
  const [request] = groups.waiting.rows;
  assert.deepEqual(request.assign, { label: `Назначить ответственного: ${request.name}`, href: `/profile?id=${request.key.slice("lead:".length)}` });
  // У руководителя ОЗО так назначают куратора.
  const uncurated = today.get("head-admissions").groups.waiting.rows.filter((row) => row.assign);
  assert.deepEqual(uncurated.map((row) => row.name), ["Жанна Вводная", "Лейла Тестовая"]);
  assert.equal(uncurated[0].assign.href, `/profile?view=needs_curator&open=${caseNo(12)}`);
  // Назначать может и тот, кто отделом не руководит: ничьи заявки стоят в его собственном списке.
  const own = today.get("sales-manager").groups.waiting.rows.filter((row) => row.source === "requests");
  assert.ok(own.length > 0 && own.every((row) => row.assign));
  // Кто не назначает, тому и кнопки нет.
  assert.equal(count(today.get("employee").html + today.get("curator").html, /data-today-assign/gu), 0);
});

test("открыто несколько людей или ничьё — в строке «Сотрудник», один — «Этап» клиента", () => {
  for (const name of ["head-sales", "head-admissions", "admin", "admin-sales", "admin-work", "head-sales-nobody"]) assert.ok(viewOf(name).columns.includes("Сотрудник") && !viewOf(name).columns.includes("Этап"), name);
  for (const name of ["employee", "curator", "head-sales-person", "head-sales-own", "head-admissions-person", "admin-person"]) assert.ok(viewOf(name).columns.includes("Этап") && !viewOf(name).columns.includes("Сотрудник"), name);
});

test("первая колонка говорит, о ком строка: в продажах — клиент, у ОЗО — студент, в рабочих задачах — сама задача", () => {
  assert.deepEqual(["head-sales", "admin-sales", "curator", "head-admissions"].map((name) => viewOf(name).columns[0]), ["Клиент", "Клиент", "Студент", "Студент"]);
  // Название рабочей задачи и есть «что сделать», а этапа у неё нет: лишних колонок не стоит.
  assert.deepEqual(viewOf("office").columns, ["Задача", "Срок"]);
  assert.deepEqual(viewOf("admin-work").columns, ["Задача", "Сотрудник", "Срок"]);
  assert.equal(viewOf("admin-work").tabs.length, 1, "человек с такими задачами один: второй ряд вкладок повторил бы первый");
});

test("ссылка на того, кого в отделе уже нет, и на неизвестную группу открывает весь отдел", () => {
  const stale = viewOf("head-sales-stale");
  assert.deepEqual(currentOf(stale), ["Весь отдел"]);
  assert.deepEqual(bandsWhere(stale, (number) => number.pressed), []);
  assert.deepEqual(keysOf(stale), keysOf(viewOf("head-sales")));
});

test("длинный список: первые десять строк и «Показать ещё» — сколько осталось", () => {
  const nobody = viewOf("head-sales-nobody");
  const [, total] = tabsOf(nobody).find(([name]) => name === "Без ответственного");
  assert.equal(nobody.rows.length, 10);
  assert.equal(nobody.more, total - 10);
  assert.equal(viewOf("head-sales-person").more, 0, "короткий список — без кнопки");
});

test("перезвон называет клиента и тогда, когда звонить смотрящему нельзя; «Позвонить» — только с открытым набором", () => {
  const dials = (name) => [...today.get(name).html.matchAll(/<button [^>]*data-testid="v3-dial-button"[^>]*>/gu)].map(([tag]) => attr(tag, "aria-label"));
  for (const name of ["admin-calls", "admin-calls-dial"]) {
    const [call, , missed] = viewOf(name).rows;
    assert.deepEqual([call.name, call.cells["Что сделать"], call.cells.Срок], ["Бермет Вымыслова", "Перезвонить клиенту", "сегодня 15:30"], name);
    assert.equal(missed.name, "Перезвонить клиенту: недозвон", `${name}: чей это лид, база не сказала — строка остаётся без клиента`);
  }
  assert.deepEqual(dials("admin-calls"), []);
  assert.deepEqual(dials("admin-calls-dial"), ["Позвонить: Бермет Вымыслова", "Позвонить: Номер +996 ••• 00 01 23"]);
  // Этап клиента — тоже его, а не задачи.
  assert.equal(viewOf("head-sales-person").rows.find((row) => row.name === "Бермет Вымыслова").cells.Этап, "Назначена встреча");
});

test("пустой день: «На сегодня всё» и одно главное действие роли; у сотрудника, чей список открыл руководитель, действия нет", () => {
  for (const [name, links] of [["empty", ["/pipeline"]], ["empty-admissions", ["/profile"]], ["head-sales-quiet", []]]) {
    const { empty, rows } = viewOf(name);
    assert.match(empty.words, /На сегодня всё/u, name);
    assert.deepEqual([empty.links, rows], [links, []], name);
  }
});

/* ---------------------------------------------------------------- лиды и конверсия отдела продаж (31.12.2026) */

/** Карточка глазами человека: заголовок, конверсия, шаги (число — ссылка на лидов, ноль — нет) и источники. */
function readSales(name) {
  const { html } = today.get(name);
  const card = /<section[^>]*data-today-sales="(team|own)"[\s\S]*?<\/section>/u.exec(html);
  if (!card) return null;
  const [markup, scope] = card;
  return {
    scope,
    title: text(/<h2[^>]*>([\s\S]*?)<\/h2>/u.exec(markup)[1]),
    conversion: text(/<div[^>]*data-sales-conversion[^>]*>([\s\S]*?)<\/div>/u.exec(markup)[1]),
    steps: Object.fromEntries(elements(markup, "li").filter(({ open }) => attr(open, "data-sales-step")).map(({ open, inner, text: words }) => [attr(open, "data-sales-step"), { words, link: inner.startsWith("<a ") ? attr(inner, "href").replaceAll("&amp;", "&") : null }])),
    sources: elements(markup, "button").filter(({ open }) => attr(open, "data-sales-source")).map(({ open }) => [attr(open, "data-sales-source"), attr(open, "aria-pressed") === "true"]),
  };
}

test("«Лиды и конверсия»: у руководителя — отдел вместе с amoCRM без авто-звонков, на вкладке человека — его числа, доли от лидов", () => {
  const head = readSales("sales-conversion-head");
  assert.equal(head.title, "Лиды и конверсия");
  assert.match(head.conversion, /8 % переданы 5 из 62$/u);
  assert.match(head.steps.leads.words, /^Лиды 62 прошлые 30 дней: 9/u);
  assert.match(head.steps.qualified.words, /^Квалифицированы 7 11 %/u);
  assert.deepEqual(head.sources.map(([source]) => source), ["total", "whatsapp", "instagram", "other", "amocrm", "calls"], "источник без лидов не показан");
  assert.deepEqual(head.sources.filter(([, pressed]) => pressed).map(([source]) => source), ["total"]);
  const person = readSales("sales-conversion-person");
  assert.match(person.conversion, /7 % переданы 1 из 14$/u);
  assert.deepEqual(person.sources.map(([source]) => source), ["total", "whatsapp", "calls"]);
  // Число — ссылка на тех же лидов: шаг, период и источник в адресе, рядом с вкладкой.
  const asked = new URLSearchParams(person.steps.handed.link.split("#")[1]);
  assert.deepEqual([asked.get("sales"), asked.get("period"), asked.get("source")], ["handed", "month", "total"]);
  assert.match(asked.get("who"), /^sales-./u);
  assert.equal(new URLSearchParams(head.steps.leads.link.split("#")[1]).get("who"), null, "весь отдел в адресе не называется");
});

test("«Лиды и конверсия»: на малой базе только числа, у нуля нажимать нечего; у продажника — свои; чужой отдел — без карточки", () => {
  const mine = readSales("sales-conversion-mine");
  assert.match(mine.conversion, /— меньше 10 лидов$/u);
  assert.match(mine.steps.qualified.words, /^Квалифицированы 1/u);
  assert.doesNotMatch(Object.values(mine.steps).map(({ words }) => words).join(" "), /%/u, "доли на малой базе нет");
  assert.deepEqual([Boolean(mine.steps.leads.link), Boolean(mine.steps.handed.link)], [true, false]);
  const seller = readSales("sales-conversion-seller");
  assert.deepEqual([seller.scope, seller.title], ["own", "Мои лиды и конверсия"]);
  assert.match(seller.conversion, /переданы 1 из 14$/u);
  assert.equal(readSales("sales-conversion-admissions-tab"), null);
  for (const name of ["curator", "preview-sales", "employee"]) assert.equal(readSales(name), null, name);
  assert.match(text(today.get("sales-conversion-failed").html), /Лиды и конверсия не прочитались\. Повторить/u);
});

test("«Лиды и конверсия» не задерживают «Сегодня»: пока цифры читаются, очередь уже на экране, на месте карточки — заглушка", () => {
  const slow = today.get("sales-conversion-slow").html;
  assert.equal(readSales("sales-conversion-slow"), null);
  assert.match(slow, /data-today-sales-loading/u);
  assert.match(text(slow), /Загружаем лиды и конверсию…/u);
  assert.ok(text(slow).includes(text(today.get("head-sales").html).slice(0, 40)), "шапка «Сегодня» на месте");
  assert.match(slow, /<table/u, "и очередь уже нарисована");
  // Кто продажи не ведёт, у того нет ни карточки, ни заглушки: цифры за ним и не читаются.
  for (const name of ["curator", "preview-sales"]) assert.doesNotMatch(today.get(name).html, /data-today-sales/u, name);
});

/* ---------------------------------------------------------------- устройство: виджеты набора, короткие файлы, токены */

test("новые файлы короче 150 строк, собраны из набора и не вводят своих цветов", () => {
  for (const file of NEW_FILES) {
    const source = read(file);
    const lines = source.split("\n").length - 1;
    assert.ok(lines <= 150, `${file}: ${lines} строк`);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl\(/u, `${file}: цвета только токенами`);
    assert.doesNotMatch(source, /text-fg\/\d|bg-[a-z-]+\/\d|opacity-/u, `${file}: без прозрачности`);
    assert.doesNotMatch(source, /dark:/u, `${file}: CRM только светлая`);
  }
  assert.match(read("src/components/staff/requests-next/RequestsNextTable.tsx"), /DataTable[\s\S]*DetailSheet/u);
  assert.match(read("src/components/staff/requests-next/RequestsNextView.tsx"), /SectionTabs/u);
  assert.match(read("src/components/staff/requests-next/RequestsNextTable.tsx"), /^"use client";/u);
  assert.match(read("src/components/staff/today-next/TodayDashboard.tsx"), /^"use client";/u);
});

test("«Заявки» всегда рисуют новый вид (#1327), читают и проверяют права как прежде", () => {
  const requests = read("src/app/(staff)/requests/page.tsx");
  assert.doesNotMatch(requests, /isNextUi/u);
  assert.match(requests, /return \(\s*<ManualLeadDisclosure>\s*<RequestsNextLazy/u);
  assert.match(requests, /return <RequestsNextInvalidLazy \/>;/u);
  assert.doesNotMatch(requests, /from "@\/components\/staff\/requests-next\/RequestsNext(View|Page)"|from "@\/components\/kit"/u, "очередь нового вида в первую загрузку страницы не входит");
  assert.doesNotMatch(requests, /<PartShell|<RequestsQueueView/u, "прежнего вида нет");
  assert.match(requests, /const \[read, owners, dial\] = await Promise\.all\(\[/u, "чтения прежние");
});

// Ленивый вход «Сегодня» проверяет поведением tests/ui-next-lazy.test.mjs, а разметка выше — это он со свойствами настоящей страницы.
test("ленивые входы «Заявок»: «use client» и подгрузка настоящего вида, свойства страницы доходят целиком", () => {
  const requests = read("src/components/staff/requests-next/RequestsNextLazy.tsx");
  assert.match(requests, /^"use client";/u);
  assert.match(requests, /import\("\.\/RequestsNextPage"\)\.then\(\(module\) => module\.RequestsNextPage\)/u);
  assert.match(requests, /import\("\.\/RequestsNextPage"\)\.then\(\(module\) => module\.RequestsNextInvalid\)/u);
  // Свойства, которые страница отдаёт ленивому входу, проходят границу сервер → клиент: данные, а не функции и объекты классов.
  // Это проверяет сам стенд на настоящей странице (`tests/e2e/flight-props.cjs`): он бросает, а не пропускает.
  assert.ok(requestsNextPropsChecked, "стенд проверил свойства ленивых входов");
});

test("список карточек телефона занимает одну колонку: длинное слово не раздвигает карточки за экран", () => {
  assert.match(read("src/components/kit/DataTableCards.tsx"), /<ul className="grid grid-cols-1 gap-2 md:hidden" data-slot="data-table-cards">/u);
});

test("панель заявки открывается адресом, а закрытие и открытие идут сразу (состояние нажатой строки)", () => {
  const table = read("src/components/staff/requests-next/RequestsNextTable.tsx");
  assert.match(table, /router\.push\(href, \{ scroll: false \}\)/u);
  assert.match(table, /requestsHref|openHref/u);
  assert.match(table, /onOpenChange=\{\(next\) => \{ if \(!next\) go\(null, listHref\); \}\}/u);
  assert.match(table, /Открываем заявку…/u, "пока запись приходит с сервера — скелет под названием строки");
});

/* ---------------------------------------------------------------- правки по ревью (27.10.2026) */

test("«Заявки»: страницы ведёт сервер — у таблицы нет своей полосы страниц, «из N» и второй «Следующая страница»", () => {
  for (const name of ["next-populated", "next-waiting", "next-calls-dial", "next-empty"]) {
    const html = nextRequests.get(name);
    assert.doesNotMatch(html, /data-slot="data-table-pagination"/u, `${name}: своей полосы страниц нет`);
    assert.doesNotMatch(text(html), /\d+–\d+ из \d+/u, `${name}: «1–N из N» по загруженным строкам не пишется`);
    assert.doesNotMatch(html, /aria-label="Строк на странице"/u, name);
  }
  assert.match(read("src/components/staff/requests-next/RequestsNextTable.tsx"), /paginate=\{false\}/u);
  assert.doesNotMatch(read("src/components/staff/requests-next/RequestsNextTable.tsx"), /pageSize=/u);
  // Набор: без `paginate` таблица листает сама, как раньше (страница «Новый вид: набор виджетов»).
  assert.match(read("src/components/kit/DataTable.tsx"), /paginate = true/u);
  assert.match(read("src/components/kit/DataTable.tsx"), /loading \|\| !paginate \? null/u);
});

test("«Заявки»: в пустой очереди одно вторичное действие («Показать все»), красная «Добавить лида» — только в шапке; панель — значения столбцом на телефоне", () => {
  const empty = nextRequests.get("next-empty");
  assert.equal(count(text(empty), /Добавить лида/gu), 1, "кнопка шапки, без второй ссылки в пустом состоянии");
  assert.match(text(empty), /Показать все/u);
  assert.doesNotMatch(empty, /underline-offset-4 hover:text-fg">Добавить лида/u, "тихой ссылки нет");
  assert.match(read("src/components/kit/KeyFacts.tsx"), /2: "grid-cols-1 @md:grid-cols-2"/u, "две колонки только от 28rem блока");
});

/* ---------------------------------------------------------------- «Сегодня» по роли (06.11.2026) */

test("«Сегодня» куратора: его студенты, документы на проверке и задачи; перезвонов и заявок продаж нет", () => {
  const { html, view, props } = today.get("curator");
  assert.deepEqual(view.tabs, []);
  assert.equal("calls" in view.numbers, false);
  assert.deepEqual([...new Set(view.rows.map((row) => row.source))].sort(), ["chats", "handoffs", "students", "tasks"]);
  // Перезвон продаж назначен ему, но показывать его здесь нечего.
  assert.equal(props.board.own.rows.some((row) => /^Перезвонить клиенту/u.test(row.title)), false);
  assert.doesNotMatch(text(html), /Перезвонить клиенту|Новая заявка/u);
  const documents = view.rows.find((row) => row.key === `docs:${caseNo(21)}`);
  assert.equal(documents.href, `/profile?case=${caseNo(21)}&tab=documents`, "строка ведёт на вкладку «Документы» студента");
  assert.match(documents.cells["Что сделать"], /3 документа/u);
  // Переписка чужого студента — не его дело.
  assert.deepEqual(view.rows.filter((row) => row.source === "chats").map((row) => row.key), [`chat:${caseNo(13)}`]);
});

test("«Сегодня» в просмотре роли: одна страница роли без отделов и без действий; что роли не отдаётся, сказано словами", () => {
  for (const [name, sources] of [["preview-sales", ["tasks"]], ["preview-admissions", ["chats", "students", "tasks"]]]) {
    const { html, view, props } = today.get(name);
    assert.deepEqual(view.tabs, [], name);
    assert.deepEqual([...new Set(view.rows.map((row) => row.source))].sort(), sources, name);
    assert.deepEqual([props.permissions.preview, props.permissions.admin], [true, false], name);
    assert.equal(count(html, /aria-label="(?:Завершить|Действия)/gu), 0, `${name}: действий нет`);
  }
  // Чаты без ответа читаются под настоящей сессией, поэтому в просмотре роли их нет — и об этом сказано.
  assert.deepEqual(viewOf("preview-sales").notices.map(({ kind, source }) => [kind, source]), [["preview", "leads"], ["preview", "inbox"]]);
  assert.deepEqual(viewOf("preview-admissions").notices.map(({ kind, source }) => [kind, source]), [["preview", "inbox"]]);
  assert.equal("calls" in viewOf("preview-admissions").numbers, false, "«Поступление» — без звонков продаж");
});
