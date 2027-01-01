// «Новый вид» (решение владельца 27.10.2026), поток «pipelines»: «Воронка продаж» (`/pipeline`), «Воронка поступления»
// (`/admissions-pipeline`) и «Отчёт продаж» (`/finance?tab=sales`). Проверяется то, что обещано: новый вид выбирает переключатель и
// только настоящий администратор; у сотрудника, в просмотре роли и у администратора без cookie — прежняя разметка байт в байт; чтения,
// права, адреса, request_id и команды те же; числа и слова нового вида совпадают с прежним видом; перетаскивание — `@dnd-kit/core` с
// теми же серверными действиями и тем же клавиатурным путём (меню «⋯»); экраны собраны из набора виджетов короткими файлами; первая
// загрузка у остальных сотрудников не растёт (ленивые входы). Разметку дают НАСТОЯЩИЕ страницы с синтетическими данными
// (tests/e2e/boards-static-render.cjs и sales-report-next-static-render.cjs — отдельные node-процессы). Браузер —
// tests/e2e/pipelines-next-static-render.cjs и sales-report-next-static-render.cjs --screenshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { shortPersonName } from "../src/components/staff/queue/person-name.ts";
import { parsePipelineReturnTo } from "../src/lib/v3/pipeline-return.ts";

const here = (path) => fileURLToPath(new URL(`./e2e/${path}`, import.meta.url));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const spawnSurfaces = (script, flag) => JSON.parse(execFileSync(process.execPath, [here(script), flag], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 }));
const htmlByName = (surfaces) => new Map(surfaces.map((surface) => [surface.name, surface.html]));

const boardSurfaces = spawnSurfaces("boards-static-render.cjs", "--next-json");
const nextBoards = htmlByName(boardSurfaces);
/** Числа раздела «Фильтров» настоящей страницы: `null` — числа на экране нет. */
const filterCounts = (name, key) => Object.fromEntries(boardSurfaces.find((surface) => surface.name === name).menus.find((menu) => menu.key === key).options.map((option) => [option.key, option.count ?? null]));
const report = htmlByName(spawnSurfaces("sales-report-next-static-render.cjs", "--json"));
// `--next-props` настоящих страниц бросает, если свойства ленивого входа не сериализуются (RSC); серверные компоненты внутри свойств раскрываются
// (границу пересекает их результат): `flight-props-expand.cjs`.
const spawnProps = (script) => JSON.parse(execFileSync(process.execPath, [here(script), "--next-props"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const boardProps = spawnProps("boards-static-render.cjs");
const reportProps = spawnProps("sales-report-next-static-render.cjs");

const RED = /\bbg-(?:primary|accent)(?![-\w])/gu;
const count = (html, pattern) => [...html.matchAll(pattern)].length;
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => match[1]);
const text = (html) => html.replace(/<!--[\s\S]*?-->/gu, "").replace(/<script[\s\S]*?<\/script>/gu, " ").replace(/<style[\s\S]*?<\/style>/gu, " ").replace(/<[^>]+>/gu, " ").replace(/&#x27;/gu, "'").replace(/&quot;/gu, '"').replace(/\s+/gu, " ").trim();
const mainOf = (html) => html.slice(html.indexOf("<main", html.indexOf("data-shell-content")), html.lastIndexOf("</main>") + 7);
/** Таблица записей отчёта: заголовки столбцов и строки тела (разметкой). */
const recordsTable = (html) => { const at = html.indexOf('data-slot="data-table"'); return html.slice(html.indexOf("<table", at), html.indexOf("</table>", at) + 8); };
const headersOf = (html) => [...recordsTable(html).matchAll(/<th[ >][\s\S]*?<\/th>/gu)].map((match) => text(match[0]));
const tableRows = (html) => { const table = recordsTable(html); return [...table.slice(table.indexOf("<tbody"), table.indexOf("</tbody>")).matchAll(/<tr[ >][\s\S]*?<\/tr>/gu)].map((match) => match[0]); };
/** Таблица сводки по `data-testid`: слова строк с обычными пробелами. */
const summaryRows = (html, testId) => { const at = html.indexOf(`data-testid="${testId}"`); const table = html.slice(at, html.indexOf("</table>", at)); return [...table.matchAll(/<tr[ >][\s\S]*?<\/tr>/gu)].map((match) => text(match[0]).replace(/\u00a0/gu, " ")); };

const NEXT_FILES = [
  // У воронки есть папка частей рассылки (`broadcast/`): берём файлы из всех папок.
  ...readdirSync(new URL("../src/components/staff/pipeline-next", import.meta.url), { recursive: true }).filter((name) => /\.tsx?$/u.test(name)).map((name) => `src/components/staff/pipeline-next/${name}`),
  ...readdirSync(new URL("../src/components/staff/admissions-pipeline-next", import.meta.url)).map((name) => `src/components/staff/admissions-pipeline-next/${name}`),
  ...readdirSync(new URL("../src/components/staff/board-next", import.meta.url)).map((name) => `src/components/staff/board-next/${name}`),
  ...readdirSync(new URL("../src/components/staff/sales-next", import.meta.url)).map((name) => `src/components/staff/sales-next/${name}`),
  ...readdirSync(new URL("../src/components/staff/admissions-board", import.meta.url)).map((name) => `src/components/staff/admissions-board/${name}`),
  ...readdirSync(new URL("../src/components/staff/sales-report", import.meta.url)).map((name) => `src/components/staff/sales-report/${name}`),
  "src/lib/v3/sales-register-page.ts", "src/lib/sales-register-money-view.ts",
];

/* ---------------------------------------------------------------- выбор вида: переключатель и только администратор */

test("доски: новый вид рисуется каждой роли (администратор, сотрудник, просмотр роли), cookie больше нет (#1327)", () => {
  for (const name of ["sales", "sales-closed", "admissions"]) {
    for (const who of ["admin-no-cookie", "staff-cookie", "preview-cookie", "staff-no-cookie", "preview-no-cookie"]) {
      const html = nextBoards.get(`${who}-${name}`);
      // Просмотр роли: доски продаж нет (проекция передач ему отказывает), вместо экрана ошибки — тихая строка.
      const salesPreview = name === "sales" && who.startsWith("preview-");
      assert.match(html, name === "sales-closed" ? /data-testid="v3-pipeline-closed"/u
        : salesPreview ? /data-testid="v3-pipeline-preview">При просмотре роли воронка не показывается\.</u : name === "sales" ? /data-testid="v3-pipeline-card"/u : /data-slot="card"/u, `${who} ${name}: новый вид`);
    }
  }
  for (const name of ["sales", "sales-focus", "sales-handed", "sales-mine", "sales-search", "sales-volume", "sales-closed", "admissions", "admissions-curator", "admissions-first-empty", "admissions-stage"]) {
    const html = nextBoards.get(`next-${name}`);
    assert.match(html, /data-ui="next"/u, name);
    assert.doesNotMatch(html, /data-testid="v3-pipeline-lead-panel"|data-stage-rail=/u, `${name}: панели и рейки прежнего вида нет`);
    // «Все этапы» продаж — колонки без панелей, как в amoCRM (25.12.2026); один этап и доска поступления — карточки набора.
    if (/^(?:sales-(?:focus|handed)|admissions)/u.test(name)) assert.match(mainOf(html), /data-slot="card"/u, `${name}: колонки — карточки набора`);
  }
});

test("«Отчёт продаж»: новый вид у каждой роли, cookie больше нет (#1327)", () => {
  const admin = report.get("admin-cookie");
  assert.match(admin, /data-ui="next"/u);
  assert.match(admin, /data-testid="v3-sales-report"/u);
  assert.match(admin, /data-slot="data-table"/u);
  assert.match(admin, /data-testid="v3-sales-summary"/u);
  for (const name of ["admin-no-cookie", "staff-cookie"]) {
    const html = report.get(name);
    assert.match(html, /data-slot="data-table"/u, `${name}: таблица набора`);
    assert.match(html, /data-testid="sales-report-toolbar"/u, `${name}: строка фильтров`);
  }
  // Отчёт — вкладка «Финансов» (06.11.2026): страница «Финансы», ряд вкладок, продажник видит только «Отчёт продаж».
  assert.match(admin, /<h1[^>]*>Отчёты<\/h1>/u);
  assert.match(admin, /aria-label="Разделы «Отчётов»"/u);
  for (const label of ["Отчёт продаж", "Отчёт поступления", "Финансовый отчёт"]) assert.match(admin, new RegExp(`>${label}<`, "u"), `администратор: вкладка «${label}»`);
  const staff = report.get("staff-cookie");
  assert.match(staff, />Отчёт продаж</u);
  assert.doesNotMatch(staff, /Финансовый отчёт|Отчёт поступления|tab=finance|tab=admissions/u, "продажник не видит ни финансовых вкладок, ни их адресов");
  // Просмотр роли — «Нет доступа» (решение владельца 06.11.2026).
  const preview = report.get("preview-cookie");
  assert.match(preview, /data-testid="v3-finance-denied"/u);
  assert.doesNotMatch(preview, /data-slot="data-table"|data-testid="sales-report-toolbar"/u);
  // Столбцы таблицы отдела по порядку (владелец 27.12.2026), плюс «Долг» и действие.
  assert.deepEqual(headersOf(admin), ["№", "ФИО", "Номер телефона аппликанта", "Страна", "ФИО родителей", "Номер телефона родителей", "Сумма договора", "Валюта договора", "Дата подписания договора",
    "Сумма оплаты", "Валюта оплаты", "Дата оплаты", "Чек", "Университет", "Программа", "Направление", "Интейк", "Статус", "Менеджер", "Доп оплаты (чек прикрепите)", "Дата (доп оплаты)", "Долг", "Действие"]);
  const alina = tableRows(admin).find((row) => row.includes("Алина Переданная"));
  for (const value of ["+996 000 000 001", "Малайзия", "1 500,00", "USD", "22.09.2026", "600,00", "UCSI University", "Бакалавриат", "2027", "Частично оплачено", "Санжар Эскизов", "900 USD"]) {
    assert.ok(text(alina).replace(/\u00a0/gu, " ").includes(value), `в строке «${value}»`);
  }
  assert.match(admin, /data-testid="sales-plan-table"/u);
  assert.match(admin, /data-summary-row="total"/u);
  // Поиск и одна кнопка «Фильтры» (15.11.2026, решение упростить отчёт): прежнего ряда кнопок-фильтров в новом виде нет.
  const toolbarAt = admin.indexOf('data-testid="sales-report-toolbar"');
  const toolbar = admin.slice(toolbarAt, admin.indexOf("<table", toolbarAt));
  assert.match(toolbar, /data-testid="list-filters"/u, "кнопка «Фильтры»");
  assert.doesNotMatch(toolbar, /sales-review-toggle|>Сверено<|>Архив<|popovertarget/u, "переключатели и меню — внутри панели, а не строкой");
  assert.match(read("src/components/staff/sales-next/SalesRegisterNextView.tsx"), /<SalesFilterBar /u);
});

test("свойства ленивых входов — данные: страницы отдают их через границу сервер → клиент без функций и экземпляров классов", () => {
  assert.deepEqual(Object.keys(boardProps).sort(), ["next-admissions", "next-sales", "next-sales-closed", "next-sales-lead"]);
  assert.deepEqual(Object.keys(reportProps).sort(), ["import", "managers", "report", "report-edit", "report-record"]);
  // Те же чтения, что у прежней страницы: доска получает данные и права, а не готовый вид; панель записи и форма плана — серверные части.
  for (const key of ["stages", "leads", "ownerOptions", "query", "today", "unsorted"]) assert.ok(boardProps["next-sales"].includes(key), `доска продаж: ${key}`);
  for (const key of ["rows", "query", "boardUnavailable", "truncated", "toolbar"]) assert.ok(boardProps["next-admissions"].includes(key), `доска поступления: ${key}`);
  for (const key of ["summary", "summaryActions", "table", "plan", "toolbar", "period", "dynamics", "tabs"]) assert.ok(reportProps.report.includes(key), `отчёт: ${key}`);
});

/* ---------------------------------------------------------------- «Воронка продаж»: те же лиды, срезы, фильтры и действия */

/** Чипы выбранного под строкой: слова и адрес, по которому крестик снимает только этот выбор. */
const appliedChips = (name) => [...mainOf(nextBoards.get(name)).matchAll(/data-testid="list-filter-applied" href="([^"]*)">([\s\S]*?)<\/a>/gu)].map((match) => [text(match[2]), decodeURIComponent(match[1].replace(/&amp;/gu, "&"))]);

test("«Воронка продаж»: те же лиды в тех же колонках, что у прежней доски; колонки — шаги amoCRM; этап и «Переданы» открываются адресом `?stage=`", () => {
  for (const [, nextName] of [["sales", "next-sales"], ["sales-mine", "next-sales-mine"], ["sales-search", "next-sales-search"], ["sales-volume", "next-sales-volume"]]) {
    const next = nextBoards.get(nextName);
    const working = (html) => all(html, /data-testid="v3-pipeline-card"[^>]*data-lead-id="([^"]+)"/gu);
    assert.ok(working(next).length > 0, nextName);
    // Девять шагов amoCRM по порядку («Связались» убран, 25.12.2026).
    const columns = all(next, /data-testid="v3-pipeline-column" data-stage="([a-z_]+)"/gu);
    assert.deepEqual(columns, ["new", "no_answer", "qualified", "region", "meeting_scheduled", "meeting_completed", "meeting_no_show", "potential", "partnership"], nextName);
  }
  // Числа в шапках столбцов: сумма — число лидов в работе из заголовка, «Переданы» в неё не входят.
  assert.deepEqual(all(nextBoards.get("next-sales"), /data-testid="v3-pipeline-column-count">([^<]*)</gu).map((words) => Number.parseInt(words, 10)), [3, 2, 2, 0, 1, 2, 0, 2, 0]);
  const focus = nextBoards.get("next-sales-focus");
  assert.equal(count(focus, /data-testid="v3-pipeline-column"/gu), 1, "фокус на этапе: одна колонка");
  assert.match(focus, /data-focus="qualified"/u);
  assert.equal(count(nextBoards.get("next-sales-handed"), /data-testid="v3-pipeline-card"/gu), 2, "«Переданы»: две карточки");
});

test("«Воронка продаж» (25.12.2026, как в amoCRM): над столбцами одна строка — название с числом, поиск, «Фильтры», «Закрытые», «Добавить лида»; вкладок этапов нет, выбранное — чипами под строкой", () => {
  for (const name of ["next-sales", "next-sales-focus", "next-sales-mine", "next-sales-volume"]) {
    const main = mainOf(nextBoards.get(name));
    const line = main.slice(main.indexOf('data-slot="page-header"'), main.indexOf('<div class="mt-6'));
    const parts = [/<h1/u, /role="search"/u, /data-testid="list-filters"/u, /data-testid="v3-pipeline-closed-link"/u, /aria-controls="manual-lead-panel"/u].map((part) => line.search(part));
    assert.ok(parts.every((at, index) => at >= 0 && at > (parts[index - 1] ?? -1)), `${name}: всё в одной строке по порядку: ${parts}`);
    assert.equal(count(main, /role="search"/gu), 1, `${name}: второй строки инструментов нет`);
    assert.doesNotMatch(main, /<nav\b/u, `${name}: ряда вкладок этапов нет`);
  }
  // Число у названия — сколько лидов на экране: этап отбирает так же, как ответственный и срок.
  const heading = (name) => text(nextBoards.get(name).match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0]);
  assert.deepEqual(["next-sales", "next-sales-focus", "next-sales-handed"].map(heading), ["Воронка продаж 12", "Воронка продаж 2", "Воронка продаж 2"]);
  assert.deepEqual(appliedChips("next-sales"), [], "ничего не выбрано — под строкой сразу столбцы");
  assert.doesNotMatch(nextBoards.get("next-sales"), /data-testid="v3-pipeline-applied"/u);
  assert.deepEqual(appliedChips("next-sales-focus"), [["Этап: Лид квалифицирован", "/pipeline"]]);
  assert.deepEqual(appliedChips("next-sales-handed"), [["Этап: Переданы", "/pipeline"]]);
  assert.deepEqual(appliedChips("next-sales-mine"), [["Ответственный: Мои", "/pipeline"]]);
  assert.deepEqual(appliedChips("next-sales-search"), [["Поиск: Тимур", "/pipeline"]]);
  assert.deepEqual(appliedChips("next-sales-stage-search-filtered"), [["Этап: Назначена встреча", "/pipeline?q=Айжан&due=overdue"], ["Срок: Просрочено", "/pipeline?q=Айжан&stage=meeting_scheduled"], ["Поиск: Айжан", "/pipeline?stage=meeting_scheduled&due=overdue"]],
    "крестик снимает только свой выбор, остальное остаётся");
  // «Сбросить» — когда выбрано больше одного: у одного выбора уже есть свой крестик.
  const reset = (name) => /<a [^>]*href="\/pipeline"[^>]*>Сбросить<\/a>/u.test(mainOf(nextBoards.get(name)));
  assert.deepEqual(["next-sales", "next-sales-focus", "next-sales-mine", "next-sales-stage-search-filtered"].map(reset), [false, false, false, true]);
});

test("«Воронка продаж»: строка поиска и фильтров — те же части, что у прежней страницы (адреса, скрытые поля, «Закрытые»); красная кнопка одна; этап меняют «⋯» у каждой карточки", () => {
  assert.equal(count(mainOf(nextBoards.get("next-sales")), RED), 1, "сплошной красный — «Добавить лида»");
  assert.match(text(mainOf(nextBoards.get("next-sales"))), /Добавить лида/u);
  // Перетаскивание (28.12.2026) и его правила проверяет в браузере `sales-board-moves.test.mjs`; «Переданы» не двигаются.
  const cards = (name) => count(nextBoards.get(name), /data-testid="v3-pipeline-card"/gu);
  const menus = (name) => count(nextBoards.get(name), /data-testid="v3-pipeline-move"/gu);
  assert.equal(menus("next-sales"), cards("next-sales"));
  assert.equal(menus("next-sales-handed"), 0);
});

test("«Воронка продаж» (28.12.2026): нажатие на лида открывает его карточку, а «← Воронка продаж» вернёт на эту же доску к этому лиду", () => {
  const links = (name) => [...nextBoards.get(name).matchAll(/<a [^>]*data-lead-link="([^"]+)"[^>]*>/gu)]
    .map(([tag, id]) => [id, new URL(/ href="([^"]+)"/u.exec(tag)[1].replace(/&amp;/gu, "&"), "https://x.invalid")]);
  // Колонки всех этапов, этап строками, «Переданы», «Мои» и поиск: у каждого лида одна и та же ссылка с возвратом к тому же виду доски.
  for (const [name, view] of [["next-sales", ""], ["next-sales-focus", "stage=qualified"], ["next-sales-handed", "stage=handed_off"],
    ["next-sales-mine", "assignment=mine"], ["next-sales-search", `q=${encodeURIComponent("Тимур")}`]]) {
    const found = links(name);
    assert.ok(found.length > 0, name);
    for (const [id, href] of found) {
      assert.deepEqual([href.pathname, href.searchParams.get("id")], ["/profile", id], `${name}: карточка этого лида`);
      const returnTo = href.searchParams.get("returnTo");
      assert.equal(parsePipelineReturnTo(returnTo), returnTo, `${name}: карточка принимает этот адрес возврата`);
      const back = new URL(returnTo, "https://x.invalid");
      assert.equal(back.searchParams.get("lead"), id, `${name}: возврат к этому лиду`);
      back.searchParams.delete("lead");
      assert.equal(back.pathname + back.search, `/pipeline${view ? `?${view}` : ""}`, `${name}: фильтры сохранены`);
    }
  }
  // Боковой панели нет: ни своей разметки, ни адреса, который бы её открывал.
  for (const name of ["next-sales", "next-sales-lead"]) assert.doesNotMatch(nextBoards.get(name), /role="dialog"|data-slot="sheet-content"/u, name);
});

test("«Воронка продаж»: вернулись из карточки (`?lead=`) — этот лид отмечен на доске", () => {
  const marked = all(nextBoards.get("next-sales-lead"), /data-testid="v3-pipeline-card" data-lead-id="([^"]+)" aria-current="true"/gu);
  assert.deepEqual(marked, ["dddddddd-3333-4333-8333-000000000005"]);
  assert.doesNotMatch(nextBoards.get("next-sales-lead"), /data-testid="v3-pipeline-lead-missing"/u);
  assert.deepEqual(all(nextBoards.get("next-sales"), /data-testid="v3-pipeline-card"[^>]*aria-current="true"/gu), []);
});

test("«Воронка продаж»: закрытые лиды — тот же список в рамке нового вида с возвратом к доске", () => {
  const next = nextBoards.get("next-sales-closed");
  assert.match(next, /data-testid="v3-pipeline-closed"/u);
  assert.match(text(next), /Закрытые лиды/u);
  assert.match(next, /href="\/pipeline"/u, "возврат к доске");
});

test("«Воронка продаж»: числа в заголовке и в «Фильтрах» — из одного чтения; чтение обрезано (4000+ лидов) — нет ни одного", () => {
  const heading = (html) => text(html.match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0]);
  const full = nextBoards.get("next-sales");
  const cut = nextBoards.get("next-sales-truncated");
  assert.equal(heading(full), "Воронка продаж 12");
  assert.match(text(mainOf(cut)), /Прочитаны первые 4000 лидов — уточните поиск или фильтры\./u, "обрыв чтения назван");
  assert.equal(heading(cut), "Воронка продаж", "в заголовке числа нет");
  const stages = { new: 3, no_answer: 2, qualified: 2, region: 0, meeting_scheduled: 1, meeting_completed: 2, meeting_no_show: 0, potential: 2, partnership: 0, closed: null };
  assert.deepEqual(filterCounts("next-sales", "stage"), stages, "у этапов — те же числа, что в шапках столбцов");
  assert.deepEqual(filterCounts("next-sales-focus", "stage"), stages, "выбран один этап — у остальных прежние числа, а не ноль");
  const due = (name) => Object.values(filterCounts(name, "due"));
  assert.ok(due("next-sales-focus").some((number) => number > 0) && due("next-sales-focus").every((number, index) => number === null || number <= Math.min(2, due("next-sales")[index])), "«Срок» считает лидов выбранного этапа: их два");
  for (const key of ["stage", "due"]) assert.ok(Object.values(filterCounts("next-sales-truncated", key)).every((number) => number === null), `${key}: частичное число не выдаётся за общее`);
});

/* ---------------------------------------------------------------- «Воронка поступления» */

test("«Воронка поступления»: одна доска без вкладок (владелец, 15.12.2026), те же поиск и фильтры; «Добавить студента» — единственный красный", () => {
  for (const [, nextName] of [["admissions", "next-admissions"], ["admissions-curator", "next-admissions-curator"], ["admissions-first-empty", "next-admissions-first-empty"], ["admissions-stage", "next-admissions-stage"]]) {
    const next = nextBoards.get(nextName);
    assert.ok(all(next, /data-student-case-id="([^"]+)"/gu).length > 0 || nextName.endsWith("first-empty"), `${nextName}: дела на доске`);
  }
  const next = mainOf(nextBoards.get("next-admissions"));
  assert.doesNotMatch(next, /aria-label="Разделы воронки поступления"/u, "вкладок «Поступление» и «Виза и выезд» нет");
  assert.equal(count(next, /data-testid="v3-admissions-pipeline-card"/gu), 12, "все двенадцать дел — на одной доске, и в шагах визы и выезда тоже");
  assert.equal(count(next, RED), 1);
  assert.match(text(next), /Добавить студента/u);
  assert.doesNotMatch(text(next), /на проверку/u, "очередей проверки в шапке больше нет (EVO Docs убран, 17.11.2026)");
  assert.doesNotMatch(next, /aria-label="Очереди на проверку"/u);
});

/** Разметка колонки доски: от открывающего `<section` с этим атрибутом до следующей колонки. */
const sectionOf = (html, attribute) => {
  const at = html.indexOf(attribute);
  assert.ok(at >= 0, `есть колонка ${attribute}`);
  const start = html.lastIndexOf("<section", at);
  const next = html.indexOf("<section", at);
  return html.slice(start, next < 0 ? html.length : next);
};

test("«Воронка поступления» Малайзии (26.12.2026): «Успешно завершённые» после «Прибыл», пункт меню — тому, кто может завершить дело", () => {
  const board = mainOf(nextBoards.get("next-admissions-my"));
  const columns = all(board, /<section[^>]*data-testid="v3-admissions-(?:pipeline|completed)-column"[^>]*data-stage-tone="([a-z_]+)"/gu);
  assert.equal(columns.length, all(board, /data-testid="v3-admissions-pipeline-column"/gu).length + 1);
  assert.match(board, /data-testid="v3-admissions-pipeline-column" data-stage="arrived"[\s\S]*data-testid="v3-admissions-completed-column"/u, "после «Прибыл»");
  const completed = sectionOf(board, 'data-testid="v3-admissions-completed-column"');
  assert.equal(count(completed, /data-testid="v3-admissions-completed-card"/gu), 2);
  assert.doesNotMatch(completed, /v3-admissions-pipeline-move/u, "завершённые не двигаются: меню нет");
  // Каждая ссылка на дело — и завершённое — помнит доску, с которой открыли.
  const links = all(board, /href="(\/profile\?case=[^"]+)"/gu).map((href) => new URL(href.replace(/&amp;/gu, "&"), "https://x.invalid").searchParams.get("returnTo"));
  assert.ok(links.length > 2);
  for (const returnTo of links) assert.equal(returnTo, "/admissions-pipeline?country=MY");
  // Пункт меню «…» есть на каждой карточке этапа у того, кто может завершить дело, и ни у кого без права.
  const menuItems = (html) => count(html, /<button type="button" class="[^"]*">Успешно завершённые…<\/button>/gu);
  assert.equal(menuItems(board), count(board, /data-testid="v3-admissions-pipeline-card"/gu));
  assert.ok(menuItems(board) > 0);
  assert.equal(menuItems(nextBoards.get("next-admissions-my-staff")), 0);
  assert.match(nextBoards.get("next-admissions-my-staff"), /data-testid="v3-admissions-completed-column"/u, "колонку он видит");
});

test("«Успешно завершённые» (27.12.2026) — последняя колонка на каждой доске: только дела её страны, точка цвета колонки, число студентов сверху — дела в работе", () => {
  for (const [name, completedCases] of [["next-admissions-cn", 1], ["next-admissions-cz", 1], ["next-admissions-my", 2], ["next-admissions-europe", 1], ["next-admissions", 4]]) {
    const board = mainOf(nextBoards.get(name));
    const kinds = all(board, /<section[^>]*data-testid="v3-admissions-(pipeline|completed)-column"/gu);
    assert.equal(kinds.at(-1), "completed", `${name}: последняя`);
    assert.equal(kinds.filter((kind) => kind === "completed").length, 1, name);
    const completed = sectionOf(board, 'data-testid="v3-admissions-completed-column"');
    assert.equal(count(completed, /data-testid="v3-admissions-completed-card"/gu), completedCases, name);
    // У Чехии шага «Прибыл» нет: точка всё равно цвета колонки, а не соседнего шага.
    const band = /data-stage-tone="([^"]+)"/u.exec(completed)?.[1];
    assert.deepEqual([...new Set(all(completed, /data-stage-tone="([^"]+)" data-testid="v3-admissions-card-stage"/gu))], [band], name);
  }
});

test("«Воронка поступления» на телефоне: этап из адреса `?stage=` открыт и выбран в «Этапе» — и «Успешно завершённые» тоже", () => {
  // Выбор «Этап» — внутри доски (в форме «Добавить студента» свой список этапов).
  const selected = (html) => html.slice(html.indexOf('data-testid="v3-admissions-pipeline-board"')).match(/<option value="([a-z_]+)" selected="">/u)?.[1];
  const visible = (html) => all(html, /<section[^>]*data-stage-tone="([a-z_]+)" class="min-w-0 rounded-card block/gu);
  assert.equal(selected(nextBoards.get("next-admissions-stage")), "ready_to_submit");
  assert.deepEqual(visible(nextBoards.get("next-admissions-stage")), ["ready_to_submit"]);
  const completed = nextBoards.get("next-admissions-my-completed");
  assert.equal(selected(completed), "completed");
  assert.match(sectionOf(completed, 'data-testid="v3-admissions-completed-column"'), /class="min-w-0 rounded-card block/u);
});

test("«Воронка поступления»: общее число студентов сверху совпадает со всеми делами под фильтром, включая скрытые за «Показать ещё»", () => {
  // Дела в работе: завершённые (своя колонка, 27.12.2026) в число сверху не входят.
  const cards = (html) => count(html, /data-testid="v3-admissions-pipeline-card" data-student-case-id="/gu);
  const visibleCards = (html) => count(html, /data-testid="v3-admissions-pipeline-card"/gu);
  const total = (html) => {
    const at = html.indexOf('data-testid="v3-admissions-student-count"');
    if (at < 0) return "";
    const open = html.lastIndexOf("<span", at);
    let depth = 0;
    for (let index = open; index < html.length; index += 1) {
      if (html.startsWith("<span", index)) depth += 1;
      if (html.startsWith("</span>", index)) {
        depth -= 1;
        if (depth === 0) return text(html.slice(open, index + 7));
      }
    }
    return "";
  };
  const heading = (html) => text(html.match(/<h1[^>]*>[\s\S]*?<\/h1>/u)?.[0] ?? "");
  const allBoard = nextBoards.get("next-admissions");
  assert.equal(heading(mainOf(allBoard)), "Воронка поступления");
  assert.equal(total(allBoard), "12 студентов");
  assert.equal(cards(allBoard), 12);
  const china = nextBoards.get("next-admissions-cn");
  assert.equal(heading(mainOf(china)), "Китай");
  assert.equal(total(china), "5 студентов");
  assert.equal(cards(china), 5);
  const search = nextBoards.get("next-admissions-search");
  assert.equal(total(search), "1 студент");
  assert.equal(cards(search), 1);
  assert.match(text(search), /Айжан Примерова/u);
  const chinaSearch = nextBoards.get("next-admissions-cn-search");
  assert.equal(total(chinaSearch), "1 студент");
  assert.equal(cards(chinaSearch), 1);
  const overdue = nextBoards.get("next-admissions-overdue");
  assert.equal(total(overdue), "3 студента");
  assert.equal(cards(overdue), 3);
  const volume = nextBoards.get("next-admissions-volume");
  assert.ok(visibleCards(volume) < 51, "длинная колонка сначала показывает не все карточки");
  assert.match(text(volume), /Показать ещё/u);
  assert.equal(total(volume), "51 студент", "число сверху — все дела доски, включая скрытые за «Показать ещё»");
  const uae = nextBoards.get("next-admissions-first-empty");
  assert.equal(total(uae), "2 студента");
  assert.equal(cards(uae), 2);
});

test("«Воронка поступления», «Страна: Китай»: семь колонок Китая в одном ряду, дела вне доски Китая — в ближайшей колонке; остальные доски как были", () => {
  const titles = (html) => all(html, /data-testid="v3-admissions-pipeline-column" data-stage="([a-z_]+)"/gu);
  const china = mainOf(nextBoards.get("next-admissions-cn"));
  // Одна доска (владелец, 15.12.2026): поступление, виза, выезд и «Прибыл» — колонки одного ряда.
  assert.deepEqual(titles(china), ["documents", "ready_to_submit", "awaiting_decision", "confirmed", "visa", "predeparture", "arrived"]);
  for (const word of ["Сбор документов", "Подача", "Ожидание"]) assert.match(text(china), new RegExp(word, "u"), word);
  // Форма «Добавить студента» на той же странице: пока страна не выбрана, её этапы — общие; проверяется сама доска.
  const board = china.slice(china.indexOf('data-testid="v3-admissions-pipeline-board"'));
  assert.doesNotMatch(text(board), /Новые|Подбор вузов/u);
  for (const word of ["Приглашение", "Виза", "Билеты &(?:amp;)? выезд"]) assert.match(text(board), new RegExp(word, "u"), word);
  // «Прибыл» — своя колонка (владелец, 14.12.2026): подпись стоит в самой колонке, а не в форме.
  assert.match(text(china.match(/data-stage="arrived"[\s\S]*?<\/section>/u)?.[0] ?? ""), /Прибыл/u);
  // «Айжан Примерова» (`new`) и «Нурсултан-Бекмурза…» (`shortlist`) не пропали: они в «Сбор документов».
  const documents = china.match(/data-stage="documents"[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.match(documents, /Айжан Примерова/u);
  assert.match(documents, /Нурсултан-Бекмурза/u);
  assert.doesNotMatch(china, /aria-label="Разделы воронки поступления"/u);
  // Все страны — все двенадцать известных колонок в одном ряду (шаги досок Европы, миграция 401, тоже).
  assert.deepEqual(titles(mainOf(nextBoards.get("next-admissions"))),
    ["new", "shortlist", "documents", "ready_to_submit", "awaiting_decision", "confirmed", "scholarship", "ddv", "visa", "insurance", "predeparture", "arrived"]);
});

test("«Воронка поступления»: перетаскивание — `@dnd-kit/core` с теми же серверными действиями; клавиатура и телефон — прежнее меню «⋯ → Переместить в…»; движок общий с прежней доской", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies["@dnd-kit/core"], "6.3.1", "точная версия без «^»");
  assert.equal(pkg.dependencies["@dnd-kit/sortable"], undefined, "перестановки внутри колонки нет (порядок задаёт сервер): sortable не нужен");
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.packages["node_modules/@dnd-kit/core"].version, "6.3.1");
  assert.equal(lock.packages["node_modules/@dnd-kit/core"].license, "MIT");
  const card = read("src/components/staff/admissions-pipeline-next/AdmissionsCardNext.tsx");
  assert.match(card, /useDraggable\(\{ id: row\.studentCaseId/u);
  for (const name of ["next-admissions", "next-admissions-my"]) {
    const html = nextBoards.get(name);
    assert.equal(count(html, /data-testid="v3-admissions-pipeline-move"/gu), count(html, /data-testid="v3-admissions-pipeline-card"/gu), `${name}: меню у каждой карточки`);
  }
  const board = read("src/components/staff/admissions-pipeline-next/AdmissionsBoardNext.tsx");
  // Мышь и палец — разные датчики: `PointerSensor` перехватывает и касание (`pointerdown` приходит раньше `touchstart`), `TouchSensor` с удержанием
  // тогда не срабатывает никогда, а жест забирает прокрутка и отменяет перетаскивание (CDP-проверка в pipelines-next-static-render.cjs).
  assert.match(board, /MouseSensor[\s\S]*TouchSensor/u);
  assert.doesNotMatch(board.replace(/^\s*\/\/.*$/gmu, ""), /PointerSensor/u, "касание не должно попадать в датчик указателя");
  assert.match(board, /useSensor\(MouseSensor, \{ activationConstraint: \{ distance: 6 \} \}\)/u);
  assert.match(board, /useSensor\(TouchSensor, \{ activationConstraint: \{ delay: 250, tolerance: 8 \} \}\)/u);
  // Дело, отпущенное мимо колонок, никуда не двигается, и читалке об этом сказано, а не оставлено «взято».
  assert.match(board, /onDragEnd: \(\{ over \}\) => \(over \? undefined : "Перемещение отменено\."\)/u);
  // Меню «⋯» лежит внутри перетаскиваемой карточки: нажатие на пункт меню перетаскивания не начинает.
  assert.match(card, /const keepPressInMenu = \(event: SyntheticEvent\) => \{\s*if \(event\.target instanceof Element && event\.target\.closest\("\[popover\]"\)\) event\.stopPropagation\(\);/u);
  assert.match(card, /onMouseDown=\{keepPressInMenu\} onTouchStart=\{keepPressInMenu\}>\s*<AdmissionsCardMenu/u);
  // Ссылка-чип «нужен ответ» подчёркнута: рядом такой же по виду «просрочено», который не ссылка.
  assert.match(card, /<StatusBadge label=\{replyWord\} tone="warn" className="underline [^"]*" \/>/u);
  assert.doesNotMatch(board, /KeyboardSensor/u, "клавиатурный путь — меню, не второй способ перетаскивания");
  assert.match(board, /board\.moveCard\(String\(active\.id\), \{ stage: over\.id as AdmissionsPipelineStage \}, "drag"\)/u);
  assert.match(read("src/components/staff/admissions-pipeline-next/AdmissionsColumnNext.tsx"), /useDroppable\(\{ id: stage/u);
  // Движок — один: его зовёт доска; серверное действие стоит только в нём.
  const hook = read("src/components/staff/admissions-board/useAdmissionsBoard.ts");
  assert.match(hook, /moveCasePipelineAction\(/u);
  assert.match(board, /useAdmissionsBoard\(props\)/u);
  for (const file of NEXT_FILES.filter((name) => !name.endsWith("useAdmissionsBoard.ts"))) assert.doesNotMatch(read(file), /moveCasePipelineAction/u, `${file}: действие зовёт только движок`);
  // @dnd-kit — только в ленивых кусках двух досок: у остальных сотрудников его в первой загрузке нет.
  for (const file of NEXT_FILES) if (!/admissions-pipeline-next\/|\/pipeline-next\/drag\//u.test(file)) assert.doesNotMatch(read(file), /@dnd-kit/u, file);
});

/* ---------------------------------------------------------------- «Отчёт продаж»: числа и слова те же */

test("«Отчёт продаж»: записи месяца по порядку дат, деньги, долг и слова отказа — как в записи; строка фильтров — та же разметка", () => {
  const next = report.get("admin-cookie");
  const rows = tableRows(next);
  assert.equal(rows.length, 7, "7 записей сентября по дате продажи (запись без даты — в своём срезе)");
  const dates = rows.map((row) => /dateTime="(\d{4}-\d{2}-\d{2})"/u.exec(row)?.[1]);
  assert.deepEqual(dates, [...dates].sort(), "как в таблице отдела: сначала ранние даты");
  assert.deepEqual(rows.map((row) => Number(text(row).split(" ")[0])), [1, 2, 3, 4, 5, 6, 7], "«№» по порядку");
  assert.doesNotMatch(text(next), /Бекзат Тестов/u, "запись без даты продажи — не в списке месяца");
  // Слово отказа, «Уточнить», причина «остатка нет» — те же слова.
  assert.match(next, /title="Отказ, оплачено частично"/u);
  for (const word of ["стоимость не разобрана", "Статус не указан"]) assert.match(text(next), new RegExp(word, "u"), word);
  assert.equal(rows.filter((row) => /data-debt=""/u.test(row)).length, 4, "долг подсвечен и назван только там, где он есть");
  // Оплата в сомах по договору в долларах: сколько это в валюте договора по курсу EVO — у суммы оплаты (подсказка и долг).
  assert.match(next.replace(/\u00a0/gu, " "), /data-paid-contract="514,29 USD по курсу EVO"/u);
  assert.match(next, /href="[^"]*sale=undated[^"]*"[^>]*>Показать</u, "«Показать» ведёт в срез записей без даты");
});

test("«Отчёт продаж»: сводка как в таблице отдела — план, факт и поступления по менеджерам, блок валют, курсы; отдельной карточки «План месяца» нет", () => {
  const next = report.get("admin-cookie");
  // Поступления — все оплаты, и по отказу: деньги получены; в «Факт» отказ не входит.
  assert.deepEqual(summaryRows(next, "sales-plan-table"), ["Менеджер План Факт Остаток Сумма поступлений, KGS", "План продаж 35 6 29 252 500,00",
    "Санжар Эскизов — 4 — 207 500,00", "Айдана Макетова — 2 — 45 000,00"]);
  assert.deepEqual(summaryRows(next, "sales-currency-table"), ["Валюта Сумма в валюте Сумма в KGS", "USD 1 800,00 157 500,00", "KGS 95 000,00 95 000,00", "RUB 0,00 0,00", "EUR 0,00 0,00", "Всего 252 500,00"]);
  assert.deepEqual(summaryRows(next, "sales-rates-table"), ["Дата курса USD EUR RUB KZT CNY", "24.09.26 87,50 — — — —"]);
  const summary = text(next.slice(next.indexOf('data-testid="v3-sales-summary"'), next.indexOf('data-slot="data-table"'))).replace(/\u00a0/gu, " ");
  assert.match(summary, /Изменить план.*Курс EVO/u, "действия плана и курса — под сводкой");
  for (const sentence of [/Без даты продажи — 1 запись: в отчёт месяца не входят\. Показать/u, /Отказ — 1 запись: в «Факт» не входят, их оплаты есть в «Сумме поступлений»\./u,
    /Оплата не указана — 2 записи: в поступления не вошли\./u]) assert.match(summary, sentence);
  assert.doesNotMatch(next, />План месяца<\/h2>/u, "отдельной карточки внизу нет");
  // Сводки нет (архив) — план остаётся отдельной карточкой.
  const archive = report.get("admin-cookie-archive-management-unavailable");
  assert.doesNotMatch(archive, /data-testid="v3-sales-summary"/u);
  assert.match(archive, />План месяца<\/h2>/u);
});

test("«Отчёт продаж»: о плане, которого не прочли, не сказано ничего; нет плана — «—», а не ноль (нет чтения — нет числа)", () => {
  // Чтение плана не удалось: сказано про сбой, а «не задан» не утверждается.
  for (const name of ["admin-cookie-management-unavailable", "admin-no-cookie-management-unavailable"]) {
    assert.match(text(report.get(name)), /Не удалось проверить доступ к плану и переносу данных\./u, `${name}: сбой на виду`);
    assert.doesNotMatch(text(report.get(name)), /план не задан|План на месяц не задан|Текущий план: не задан/iu, `${name}: «не задан» не утверждается без чтения`);
    assert.doesNotMatch(text(report.get(name)), /План на месяц: \d/u, name);
  }
  // Плана на месяц нет: в строке «План продаж» — «—» вместо плана и остатка.
  assert.equal(summaryRows(report.get("admin-cookie-no-plan"), "sales-plan-table")[1], "План продаж — 6 — 252 500,00");
});

test("«Отчёт продаж»: таблица записей — прокручиваемая область с именем и фокусом клавиатуры; панель записи без действий — без пустого подвала", () => {
  const next = report.get("admin-cookie");
  assert.match(next, /<div role="region" aria-label="Записи продаж: 7" tabindex="0"/u);
  const table = read("src/components/staff/sales-next/SalesRecordsTable.tsx");
  assert.match(table, /footer=\{shown && \(shown\.open \|\| shown\.extra\) \? \(/u, "подвал панели есть, только когда в нём есть действие");
  assert.match(table, /toolbar=\{toolbar \? <div className="min-w-0 flex-1">\{toolbar\}<\/div> : null\}/u, "строка фильтров занимает всю строку инструментов, как у прежнего вида");
});

test("«Отчёт продаж»: «Убрать» / «Вернуть» — те же записи и версии, у каждой строки свой request_id; «Добавить продажу» ведёт на тот же адрес; красная кнопка одна", () => {
  const next = report.get("admin-cookie");
  const pairs = (html) => [...new Set([...html.matchAll(/name="request_id" value="([^"]+)"\/><input type="hidden" name="record_id" value="(78787878-[^"]+)"\/><input type="hidden" name="expected_version" value="([^"]+)"/gu)].map((match) => `${match[2]}|${match[3]}`))].sort();
  assert.ok(pairs(next).length >= 7);
  const ids = [...new Set(all(next, /name="request_id" value="([^"]+)"/gu))];
  assert.ok(ids.length >= 7, "у каждой строки свой request_id");
  const add = (html) => all(html, /<a [^>]*href="([^"]*new=true[^"]*)"[^>]*>Добавить продажу<\/a>/gu)[0];
  assert.match(add(next), /new=true/u);
  assert.equal(count(mainOf(next), RED), 1, "сплошной красный — «Добавить продажу»");
  assert.match(text(next), /Изменить план/u);
  assert.match(text(next), /Динамика по дням/u, "прежний раздел остаётся");
});

test("«Отчёт продаж»: в клиентские свойства таблицы не идут заметки и источник записи; модель строки — слова, как на экране", () => {
  const types = read("src/components/staff/sales-next/sales-next-types.ts");
  const rowType = types.slice(types.indexOf("export type SalesRowData"), types.indexOf("}>;", types.indexOf("export type SalesRowData")));
  for (const field of ["notes", "sourceSha256", "sourceKey", "contractNumber", "statusRaw"]) assert.doesNotMatch(rowType, new RegExp(`\\b${field}\\b`, "u"), field);
  const rows = read("src/components/staff/sales-next/sales-next-rows.ts");
  assert.match(rows, /salesRowReview\(row\)/u);
  assert.match(rows, /salesRowRemainder\(row, ctx\.rates\)/u);
  assert.match(rows, /salesWithdrawalWord\(row\.withdrawal\.kind\)/u);
  const view = read("src/components/staff/sales-next/SalesRegisterNextView.tsx");
  assert.match(view, /readSalesRegisterPage\(actor, query\)/u, "те же чтения, что у прежнего вида");
  assert.match(read("src/components/staff/SalesRegisterView.tsx"), /readSalesRegisterPage\(actor, query\)/u);
  assert.match(read("src/components/staff/sales-next/sales-next-sheet.tsx"), /<SalesRegisterForm[\s\S]*<SalesRecordPreview/u, "панель — прежние просмотр и форма");
});

/* ---------------------------------------------------------------- страницы: выбор вида, ленивые входы, первая загрузка */

test("страницы всегда рисуют новый вид (#1327) — только ленивые входы; прежних веток в страницах нет", () => {
  const pipeline = read("src/app/(staff)/pipeline/page.tsx");
  const admissions = read("src/app/(staff)/admissions-pipeline/page.tsx");
  const main = read("src/app/(staff)/main/page.tsx");
  const finance = read("src/app/(staff)/finance/page.tsx");
  const salesTab = read("src/components/staff/sales-next/SalesTabView.tsx");
  for (const page of [pipeline, admissions, main, finance]) {
    assert.doesNotMatch(page, /isNextUi/u);
    assert.doesNotMatch(page, /from "@\/components\/kit"|from "@\/components\/ui\/|from "@dnd-kit/u, "виджеты нового вида в первую загрузку страницы не входят");
  }
  assert.match(pipeline, /return \(\s*<ManualLeadDisclosure>\s*<PipelineNextLazy/u);
  assert.match(pipeline, /return <PipelineClosedNextLazy title=/u);
  assert.doesNotMatch(pipeline, /<PartShell/u, "прежнего вида на месте нет");
  assert.match(admissions, /return \(\s*<AdmissionsPipelineNextLazy/u);
  assert.doesNotMatch(admissions, /<PartShell/u);
  for (const name of ["SalesImportNextView", "SalesManagersNextView", "SalesRegisterNextView", "SalesDynamicsNextView"]) assert.match(salesTab, new RegExp(`<${name}`, "u"), name);
  assert.match(finance, /<SalesTabView /u, "«Отчёт продаж» — вкладка «Финансов»");
  for (const name of ["SalesRegisterImportView", "SalesManagerLabelsView", "SalesRegisterView", "SalesDynamicsReport"]) assert.doesNotMatch(salesTab, new RegExp(`<${name}`, "u"), `${name}: прежней ветки нет`);
});

test("ленивые входы: «use client», `next/dynamic` и `.catch(onScreenLoadFailed)`; у маршрутов есть `loading.tsx` (граница Suspense над входом)", () => {
  const entries = {
    "src/components/staff/pipeline-next/PipelineNextLazy.tsx": ["PipelineNextPage", "PipelineClosedNextPage", "PipelinePreviewNextPage"],
    "src/components/staff/admissions-pipeline-next/AdmissionsPipelineNextLazy.tsx": ["AdmissionsPipelineNextPage"],
    "src/components/staff/sales-next/SalesNextLazy.tsx": ["SalesReportNextPage", "SalesFrameNextPage"],
  };
  for (const [file, modules] of Object.entries(entries)) {
    const source = read(file);
    assert.match(source, /^"use client";/u, file);
    assert.match(source, /from "@\/components\/kit\/LoadFailed"/u);
    assert.equal(count(source, /\.catch\(onScreenLoadFailed\)/gu), modules.length, `${file}: каждый вход ловит только отказ загрузки`);
    for (const name of modules) assert.match(source, new RegExp(`module\\.${name}\\)`, "u"), `${file}: ${name}`);
    assert.doesNotMatch(source, /\.catch\(\(\) =>/u);
  }
  for (const route of ["pipeline", "admissions-pipeline", "main"]) assert.ok(existsSync(new URL(`../src/app/(staff)/${route}/loading.tsx`, import.meta.url)), `${route}: есть loading.tsx`);
  // Серверные части отчёта не тянут виджеты набора в первую загрузку (их клиентские куски приходят только лениво).
  for (const file of ["SalesRegisterNextView.tsx", "SalesFramesNext.tsx", "sales-next-sheet.tsx", "sales-next-rows.ts", "sales-next-summary.ts", "sales-next-toolbar.ts"]) {
    assert.doesNotMatch(read(`src/components/staff/sales-next/${file}`), /@\/components\/kit|radix-ui|@\/components\/ui\/(?!card)/u, `${file}: без клиентских виджетов`);
  }
});

test("новые файлы короче 150 строк, собраны из набора и не вводят своих цветов", () => {
  for (const file of NEXT_FILES) {
    const source = read(file);
    const lines = source.split("\n").length - 1;
    // Движок доски поступления и чтения отчёта — вынесенный без изменений прежний код (не виджеты): они длиннее.
    const moved = ["admissions-board/useAdmissionsBoard.ts", "admissions-board/AdmissionsCardMenu.tsx", "lib/v3/sales-register-page.ts"].some((name) => file.endsWith(name));
    if (moved) continue;
    assert.ok(lines <= 150, `${file}: ${lines} строк`);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl\(/u, `${file}: цвета только токенами`);
    assert.doesNotMatch(source, /text-fg\/\d|bg-[a-z-]+\/\d|opacity-(?!40)/u, `${file}: без прозрачности`);
    assert.doesNotMatch(source, /dark:/u, `${file}: CRM только светлая`);
  }
  assert.match(read("src/components/staff/board-next/BoardColumnCard.tsx"), /Card size="sm"/u);
  // Одна доска без вкладок (владелец, 15.12.2026): рамка страницы, строка инструментов и доска.
  assert.match(read("src/components/staff/admissions-pipeline-next/AdmissionsPipelineNextPage.tsx"), /<PageShell[\s\S]*<AdmissionsBoardNext/u);
  // Страна в шапке (18.12.2026): заголовок называет выбранную страну.
  assert.match(read("src/components/staff/admissions-pipeline-next/AdmissionsPipelineNextPage.tsx"), /title=\{countryTitle \?\? "Воронка поступления"\}/u);
  assert.match(read("src/components/staff/sales-next/SalesRecordsTable.tsx"), /<DataTable[\s\S]*<DetailSheet/u);
  assert.match(read("src/components/staff/sales-next/SalesRateSheet.tsx"), /<DetailSheet/u);
  assert.match(read("src/components/staff/sales-next/SalesRecordsTable.tsx"), /^"use client";/u);
  assert.match(read("src/components/staff/sales-next/SalesRecordsTable.tsx"), /searchable=\{false\}[\s\S]*paginate=\{false\}/u, "поиск, фильтры и страницы ведёт сервер");
});

test("набор: у `DataTable` есть `searchable` (по умолчанию включён); без него поля поиска нет, остальное то же", () => {
  const table = read("src/components/kit/DataTable.tsx");
  assert.match(table, /searchable = true/u);
  assert.match(table, /placeholder=\{searchable \? searchPlaceholder : null\}/u);
  const toolbar = read("src/components/kit/DataTableToolbar.tsx");
  assert.match(toolbar, /placeholder === null \? null/u);
  assert.match(read("docs/design/crm-ui-reference.md"), /searchable\?: boolean/u, "каталог набора назвал свойство");
  assert.match(read("docs/design/crm-ui-reference.md"), /`searchable=\{false\}`/u);
});

test("правила нового вида: доски — карточки набора; «Убрать» и «Связать с лидом» остаются прежними командами; текст на экране — заголовки, данные, кнопки", () => {
  const closed = text(mainOf(nextBoards.get("next-sales-closed")));
  assert.match(closed, /Вернуть в работу/u);
  // Пояснения за «?»: «Фильтр направления точный…» остаётся на виду (предупреждение о данных), а справка «Менеджеров в отчёте» — за «?».
  const managers = read("src/components/staff/sales-next/SalesFramesNext.tsx");
  assert.match(managers, /help="Написания с разным регистром/u);
  // Предупреждения остаются на виду: сбой чтения, граница роли, неполный итог.
  assert.match(read("src/components/staff/sales-next/SalesReportNextPage.tsx"), /role=\{alert\.role\}/u);
  assert.match(report.get("admin-cookie"), /data-sales-note=""/u, "предупреждения сводки на экране, а не за «?»");
  assert.match(read("src/components/staff/sales-next/SalesFramesNext.tsx"), /Записи продаж вашей роли недоступны/u);
});

/* ---------------------------------------------------------------- исправления после независимой проверки сборки 2A (28.10.2026) */

test("Esc в панелях записи и плана: первая Esc только выводит из поля (`sheetEscape`), набранное не пропадает; в браузере — sales-report-next --screenshots", () => {
  for (const file of ["sales-next/SalesRecordsTable", "sales-next/SalesPlanCard"]) {
    const source = read(`src/components/staff/${file}.tsx`);
    assert.equal(count(source, /<DetailSheet\b/gu), 1, `${file}: одна панель`);
    assert.match(source, /onEscapeKeyDown=\{sheetEscape\}/u, `${file}: Esc решает правило боковой панели`);
    assert.match(source, /import \{ sheetEscape \} from "@\/components\/staff\/panel\/sheet-escape";/u, file);
  }
});

test("«Воронка продаж» в просмотре роли: вместо доски тихая строка и «Закрытые»; передачи и «Неразобранное» не читаются", () => {
  // Заглушки этих двух чтений (boards-fixtures.cjs) отказывают просмотру роли, как настоящие: прочитай их страница — рендер упадёт.
  for (const who of ["preview-cookie", "preview-no-cookie"]) {
    const html = nextBoards.get(`${who}-sales`);
    assert.match(html, /data-testid="v3-pipeline-preview"/u, who);
    assert.match(html, /href="\/pipeline\?view=closed"/u, who);
    assert.match(nextBoards.get(`${who}-sales-closed`), /data-testid="v3-pipeline-closed"/u, `${who}: «Закрытые» читаются и в просмотре`);
  }
});

test("«Воронка продаж»: «Неразобранное» первой колонкой; её лиды не стоят второй раз; поиск и «Мои» действуют и на неё", () => {
  const taken = "dddddddd-3333-4333-8333-000000000003";
  const hidden = "dddddddd-3333-4333-8333-000000000901";
  const unsortedCards = (html) => all(html, /data-testid="v3-pipeline-unsorted-card" data-lead-id="([^"]+)"/gu);
  const html = nextBoards.get("next-sales-unsorted");
  assert.deepEqual(all(mainOf(html), /data-testid="v3-pipeline-column" data-stage="([^"]+)"/gu).slice(0, 2), ["unsorted", "new"]);
  assert.deepEqual(unsortedCards(html), [taken, hidden]);
  assert.ok(nextBoards.get("next-sales").includes(`data-lead-link="${taken}"`), "без колонки лид стоит в «Лид распределён»");
  assert.ok(!html.includes(`data-lead-link="${taken}"`), "с колонкой — только в ней");
  assert.ok(html.includes('href="/inbox?conversation=99999999-5555-4555-8555-000000000001"'), "карточка открывает чат");
  assert.equal(count(mainOf(html), />Взять себе<\/button>/gu), 2);
  // Поиск находит только неразобранный чат: доска с колонкой, а не «лидов нет».
  const found = nextBoards.get("next-sales-unsorted-search");
  assert.doesNotMatch(found, /data-testid="v3-pipeline-no-results"/u);
  assert.deepEqual(unsortedCards(found), [taken]);
  assert.doesNotMatch(nextBoards.get("next-sales-unsorted-mine"), /data-stage="unsorted"/u);
});

test("«Воронка продаж» (28.12.2026): на доске только отмеченные этапы; «Проваленные» — последняя колонка со своим чтением", () => {
  const columns = (name) => all(mainOf(nextBoards.get(name)), /data-testid="v3-pipeline-column" data-stage="([^"]+)"/gu);
  const heading = (name) => text(nextBoards.get(name).match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0]);
  assert.deepEqual(columns("next-sales-ticks"), ["unsorted", "qualified", "potential"]);
  assert.equal(heading("next-sales-ticks"), "Воронка продаж 6", "два неразобранных и по два лида двух этапов");
  assert.deepEqual(appliedChips("next-sales-ticks"), [["Этап: отмечено 3 из 11", "/pipeline"]]);
  // «Неразобранное» не отмечено: его лиды не всплывают в «Лид распределён», где администратор видел бы их вторыми.
  assert.deepEqual(columns("next-sales-ticks-without-unsorted"), ["new", "qualified"]);
  assert.ok(!nextBoards.get("next-sales-ticks-without-unsorted").includes('data-lead-link="dddddddd-3333-4333-8333-000000000003"'));
  assert.deepEqual(columns("next-sales-ticks-none"), []);
  assert.match(text(mainOf(nextBoards.get("next-sales-ticks-none"))), /Ни один этап не отмечен\. Показать все этапы/u);
  assert.deepEqual(columns("next-sales-ticks-closed").slice(-2), ["partnership", "closed"]);
  assert.deepEqual(columns("next-sales-ticks-closed").slice(0, 2), ["unsorted", "new"]);
  // Чтение закрытых не умеет искать: колонки нет, и доска говорит об этом, а не показывает лишних.
  assert.ok(!columns("next-sales-ticks-closed-search").includes("closed"));
  assert.match(nextBoards.get("next-sales-ticks-closed-search"), /data-testid="v3-pipeline-closed-narrowed"/u);
  const other = text(mainOf(nextBoards.get("next-sales-ticks-search-other")));
  assert.match(other, /На отмеченных этапах по запросу «Айжан» лидов нет Показать все этапы/u);
});

test("«Воронка продаж»: совпало только в неотмеченном «Неразобранном» — пустой поиск не говорит «лидов нет» и ведёт ко всем этапам", () => {
  const board = mainOf(nextBoards.get("next-sales-ticks-search-unsorted"));
  assert.match(text(board), /На отмеченных этапах по запросу «стоит Малайзия» лидов нет Показать все этапы Сбросить поиск/u);
  const all = new URL(board.match(/<a[^>]*href="([^"]*)"[^>]*>Показать все этапы<\/a>/u)[1].replaceAll("&amp;", "&"), "https://x");
  assert.deepEqual([all.pathname, all.searchParams.get("q"), all.searchParams.has("stage")], ["/pipeline", "стоит Малайзия", false]);
});

test("«Воронка продаж»: число в шапке считает каждого лида один раз, когда чатов «Неразобранного» больше отданных строк", () => {
  const heading = (name) => text(nextBoards.get(name).match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0]);
  assert.equal(heading("next-sales"), "Воронка продаж 12");
  assert.equal(heading("next-sales-unsorted"), "Воронка продаж 13", "двое в колонке, один из них был среди лидов");
  assert.equal(heading("next-sales-unsorted-capped"), "Воронка продаж 13", "непоказанный чат стоит и среди лидов — в числе один раз");
  assert.equal(heading("next-sales-ticks-capped-only"), "Воронка продаж 2", "«Лид распределён» не отмечен — вычитать нечего");
  assert.equal(heading("next-sales-unsorted-beyond"), "Воронка продаж 14", "непоказанного чата среди лидов нет — он только в `total`");
});

test("«Воронка продаж»: поиск несёт с собой фильтры — ответственного, срок и отмеченные этапы, — а разделы панели названы", () => {
  const form = nextBoards.get("next-sales-search-keeps").match(/<form[^>]*role="search"[\s\S]*?<\/form>/u)[0];
  const hidden = Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/gu)].map((match) => [match[1], match[2]]));
  assert.deepEqual(Object.keys(hidden).sort(), ["due", "owner", "stage"]);
  assert.deepEqual([hidden.due, hidden.stage], ["overdue", "new.qualified"]);
  assert.match(form, /<span class="sr-only">Поиск<\/span>/u);
  assert.match(form, /type="search"[^>]*name="q"[^>]*value="Тимур"/u);
  const menus = boardSurfaces.find((surface) => surface.name === "next-sales-search-keeps").menus;
  assert.deepEqual(menus.slice(1).map((menu) => menu.label), ["Ответственный", "Срок"]);
  assert.ok(menus.find((menu) => menu.key === "owner").options.some((option) => new URL(option.href, "https://x").searchParams.get("stage") === "new.qualified"), "смена ответственного не снимает галочки");
});

test("«Фильтры» продавца: своё имя рядом с «Мои» не повторяется, ссылка по своему имени читается как «Мои» (№49)", () => {
  const owners = (name) => boardSurfaces.find((surface) => surface.name === name).menus.find((menu) => menu.key === "owner").options;
  const labels = (name) => owners(name).map((option) => option.label);
  assert.deepEqual(labels("next-sales-seller"), ["Все", "Мои", "Без ответственного", "Менеджер Второй"]);
  assert.deepEqual(owners("next-sales-seller-own").filter((option) => option.selected).map((option) => option.label), ["Мои"], "старая ссылка по своему имени — это «Мои»");
  assert.deepEqual(labels("next-sales"), ["Все", "Мои", "Без ответственного", "Менеджер Первый", "Менеджер Второй"], "другому сотруднику видны все имена");
});

test("«Воронка продаж» (26.11.2026): рабочая колонка «Всех этапов» — первые 20 и «Показать ещё»; один этап — список строк по 50", async () => {
  const model = read("src/components/staff/pipeline-next/pipeline-next-model.ts");
  assert.match(model, /export const COLUMN_STEP = 20;/u);
  assert.match(model, /return inStage\.length - limit <= COLUMN_SLACK \? inStage\.length : limit;/u, "хвост в пару карточек показывается сразу");
  assert.match(model, /Math\.max\(base, selected \+ 1\)/u, "открытый лид виден");
  assert.match(model, /: focus === "all" \? inStage\.slice\(0, columnLimit\(inStage, shown\[stage\.key\], selectedId\)\) : inStage;/u, "один этап делит строки сам (список)");
  const list = read("src/components/staff/pipeline-next/PipelineStageList.tsx");
  assert.match(list, /STAGE_LIST_STEP = 50/u);
  assert.match(list, /Math\.max\(shown, selectedAt \+ 1\)/u, "открытый лид виден среди первых строк");
  assert.match(list, /setShown\(limit \+ STAGE_LIST_STEP\);/u, "«Показать ещё» прибавляет строки");
  assert.match(list, /a\[data-lead-link\]"\)\[limit\]\?\.focus\(\)/u, "фокус — на первую новую строку");
  assert.match(list, /data-lead-link=\{lead\.id\}/u, "возврат из карточки лида — на строку");
  assert.match(list, /\{leadLabel\(lead\)\}/u);
  assert.doesNotMatch(list, /\{lead\.name\}/u);
  assert.match(list, /t-item line-clamp-2 min-w-0 break-words/u, "имя — до двух строк, как на карточке: фамилии и последние цифры звонков не режутся");
  assert.match(read("src/components/staff/pipeline-next/PipelineColumn.tsx"), /spread && !stage\.terminal \? \(\s*<PipelineStageList/u);
  // Строка — то же, что карточка доски, и не больше (решение владельца 15.11 и 27.11.2026): без «на этапе N дн»; источник — значком, как на
  // карточке (26.12.2026); ответственный — полным именем, без него «Не назначен»; у фильтра «Мои» столбца ответственного нет; на телефоне ничего не прячется.
  const code = list.replace(/\/\*[\s\S]*?\*\//gu, "");
  assert.doesNotMatch(code, /sourceLabel|stageAgeDays|[Нн]а этапе/u, "дней на этапе в строке нет");
  assert.match(list, /\{owner \?\? "Не назначен"\}/u, "без ответственного — «Не назначен»");
  assert.match(list, /showOwner \? COLUMNS\.withOwner : COLUMNS\.withoutOwner/u, "без ответственного — без его столбца");
  assert.doesNotMatch(list, /@max-\[43\.75rem\]:hidden|@\[43\.75rem\]:hidden/u, "ответственный и действие видны и на телефоне");
});

test("«Воронка продаж»: один этап — строки с лидом, значком источника, действием со сроком и ответственным; дней нет, на телефоне ничего не скрыто (27.11, 26.12.2026)", () => {
  const stageList = nextBoards.get("next-sales-focus").match(/data-testid="v3-pipeline-stage-list">([\s\S]*?<\/ul>)/u)?.[1];
  assert.ok(stageList, "один этап — список строк");
  const rows = [...stageList.matchAll(/<li data-testid="v3-pipeline-row"[\s\S]*?<\/li>/gu)].map((match) => match[0]);
  // Лиды 6 и 7 стенда («Лид квалифицирован»; ещё два лида этапа — переданные): читалка и глаз видят в строке ровно эти слова.
  assert.deepEqual(rows.map(text), [
    "Бекзат Тестов Источник: сайт Следующее действие: Подготовить договор завтра Ответственный: Менеджер Первый",
    "Айгерим Условная Источник: сайт Следующее действие: Дождаться первой оплаты сегодня Ответственный: Менеджер Первый",
  ]);
  assert.equal(text(stageList.slice(0, stageList.indexOf("<ul"))), "Лид Следующее действие Ответственный", "заголовки столбцов — без «Источник» и «На этапе»");
  for (const row of rows) {
    // Ни одна часть строки не спрятана: ни от читалки (`aria-hidden`), ни классом `hidden` — ни на телефоне, ни на компьютере. Исключение —
    // рисунок значка источника и точка ответственного (26.12.2026): слово источника читалка слышит из `sr-only`, имя — рядом с точкой.
    const content = row.replace(/<svg[^>]*aria-hidden="true"[\s\S]*?<\/svg>/gu, "").replace(/<span[^>]*data-testid="v3-pipeline-owner-dot"[^>]*><\/span>/gu, "");
    assert.match(row, /<span class="sr-only">Источник: [^<]+<\/span>/u, "источник слышен читалке словом");
    assert.doesNotMatch(content, /aria-hidden/u);
    assert.doesNotMatch(row, /class="(?:[^"]*[\s:])?hidden[\s"]/u);
    assert.match(row.match(/<a [^>]*>/u)?.[0] ?? "", /after:absolute after:inset-0/u, "нажимается вся строка");
  }
  // «Всех этапов» (#1604): у первого этапа 34 лида — открыты первые 20, под ними «Показать ещё 14» и «Весь этап · 34»; у остальных колонок кнопки нет.
  const volume = nextBoards.get("next-sales-volume");
  const newColumn = volume.slice(volume.indexOf('data-stage="new"'), volume.indexOf('data-stage="no_answer"'));
  assert.equal(count(newColumn, /data-testid="v3-pipeline-card"/gu), 20);
  assert.match(text(newColumn), /Показать ещё 14 — Лид распределён Весь этап · 34/u);
  assert.equal(count(volume, /data-testid="v3-pipeline-column-more"/gu), 1);
});

test("«Воронка поступления» (25.11.2026): «Страна» и «Куратор» — в панели «Фильтры», как на «Студентах» и в «Воронке продаж», без выпадающих списков в строке", () => {
  const page = readFileSync(new URL("../src/app/(staff)/admissions-pipeline/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<LiveFilterPanel menus=\{filterMenus\}/u);
  // Решение владельца 27.11.2026: в списке шесть стран, поэтому «Страна / Все страны», а не «Направление» списка студентов.
  assert.match(page, /key: "country", label: "Страна"/u, "поле — «Страна»");
  assert.match(page, /label: "Все страны"/u);
  assert.doesNotMatch(page, /Все направления|label: "Направление"/u, "слов «Направление» в этом фильтре нет");
  assert.doesNotMatch(page, /NavigateSelect|BoardFilters|label="Страна"/u);
  // Настоящая страница с выдуманными делами (панель закрыта и в разметку не входит): выбранные фильтры — чипами рядом с «Фильтры».
  const chips = (name) => all(nextBoards.get(name), /data-testid="list-filter-applied" href="[^"]*">([\s\S]*?)<\/a>/gu).map(text);
  assert.deepEqual(chips("next-admissions-first-empty"), ["Страна: ОАЭ"], "выбрана страна — чип «Страна: …»");
  assert.deepEqual(chips("next-admissions-curator"), ["Куратор: Куратор Один"]);
  assert.deepEqual(chips("next-admissions"), [], "ничего не выбрано — чипов нет");
  const uae = nextBoards.get("next-admissions-first-empty");
  assert.equal(all(uae, /data-student-case-id="([^"]+)"/gu).length, 2, "страна доходит до чтения доски: дел ОАЭ два, и шаг выезда на той же доске");
  assert.match(text(uae), /Элина Демо/u);
  assert.match(text(uae), /Мээрим Выпускница/u);
  assert.doesNotMatch(text(uae), /Айжан Примерова|Бекзат Тестов/u, "дел других стран на доске нет");
  assert.ok(all(nextBoards.get("next-admissions"), /data-student-case-id="([^"]+)"/gu).length > 1, "без выбора — все дела");
  // То, что панель прячет: выбор доходит до чтения и до адреса, куратора предлагают, «Сбросить» снимает оба, поиск без фильтров сбрасывается строкой.
  // Страна до чтения доски, адреса пунктов «Страна» и «Сбросить» — поведением в tests/ui-next-students.test.mjs
  // («открывается страной куратора…», 04.12.2026): страница вызывается, а не ищется текстом.
  assert.match(page, /href: boardHref\(\{ \.\.\.query, curator: option\.membershipId \}\),\s*selected: query\.curator === option\.membershipId/u);
  assert.match(page, /\.\.\.\(curatorOptions\.length > 0 \|\| query\.curator !== null \? \[\{ key: "curator", label: "Куратор", valueLabel: null, options: curatorChoices \}\] : \[\]\)/u);
  assert.match(page, /\.\.\.\(query\.curator !== null && !curatorOptions\.some\(\(option\) => option\.membershipId === query\.curator\)\s*\? \[\{ key: query\.curator, label: "Выбранный куратор", href: boardHref\(query\), selected: true \}\]/u,
    "куратор из адреса, которого нет в списке, не пропадает из панели");
  // Что «Сбросить» снимает все фильтры, проверяет поведением тест страницы в tests/ui-next-students.test.mjs.
  assert.match(page, /<LiveFilterPanel menus=\{filterMenus\} resetHref=\{filtersActive \? resetHref : null\} \/>/u, "«Сбросить» в панели, когда что-то выбрано");
  // 04.12.2026: поиск отбирает карточки на месте и стирается своей кнопкой «Очистить поиск» в поле, отдельной ссылки «Сбросить» в строке нет.
  assert.match(page, /<BoardInstantSearch\s/u);
  assert.doesNotMatch(page, /<BoardReset /u);
});

test("«Воронка поступления» (26.11.2026): длинная колонка — первые 20 дел и «Показать ещё»; куратор на карточке — видимым коротким именем, без круга с инициалами", () => {
  const documents = sectionOf(nextBoards.get("next-admissions-volume"), 'data-stage="documents"');
  assert.equal(count(documents, /data-testid="v3-admissions-pipeline-card"/gu), 20, "первые 20 дел");
  assert.match(documents, /data-testid="v3-admissions-column-more"/u, "остальные — по кнопке");
  assert.match(read("src/components/staff/admissions-pipeline-next/AdmissionsColumnNext.tsx"), /useDroppable\(\{ id: stage/u, "бросить можно и на свёрнутую колонку");
  // Решение владельца 06.11.2026 (подтверждено 27.11): «Умут М.» — видимый текст карточки; «страна · вуз» — своя строка.
  // 07.12.2026 владелец убрал круги с инициалами («БЖ», «АМ», «УМ») везде: у куратора на карточке только имя.
  const card = read("src/components/staff/admissions-pipeline-next/AdmissionsCardNext.tsx");
  // Имя куратора — видимый текст на настоящей доске, полное — в подсказке; ни круга, ни подписи только для читалки.
  const board = nextBoards.get("next-admissions");
  const curators = [...board.matchAll(/<p class="[^"]*" title="([^"]+)" data-testid="v3-admissions-card-curator">([\s\S]*?)<\/p>/gu)];
  assert.ok(curators.length > 0, "на доске есть карточки с куратором");
  for (const [, full, inner] of curators) {
    assert.equal(inner, shortPersonName(full), `«${full}» — коротким именем, одним текстом`);
    assert.doesNotMatch(inner, /</u, "внутри строки куратора нет ни круга, ни вложенных подписей");
  }
  assert.doesNotMatch(board, /v3-initials/u, "кругов с инициалами на доске нет");
  assert.match(card, /<p className="t-meta min-w-0 truncate pe-8 text-fg-2" title=\{secondLine\}>\{secondLine\}<\/p>/u, "«страна · вуз» — одна строка");
});

test("«Воронка продаж» (07.12.2026, владелец убрал инициалы): ответственный на карточке — коротким именем с полным в подсказке, кругов нет; с 25.12.2026 назван и в «Моих», как в amoCRM", () => {
  const board = mainOf(nextBoards.get("next-sales"));
  const owners = [...board.matchAll(/<span class="[^"]*" title="([^"]+)" data-testid="v3-pipeline-card-owner">([^<]*)<\/span>/gu)];
  assert.ok(owners.length > 0, "на доске есть лиды с ответственным");
  for (const [, full, shown] of owners) assert.equal(shown, shortPersonName(full), `«${full}» — «Имя Ф.»`);
  assert.doesNotMatch(board, /v3-initials/u, "кругов с инициалами нет");
  const mineMain = mainOf(nextBoards.get("next-sales-mine"));
  const mine = mineMain.slice(mineMain.indexOf('data-testid="v3-pipeline-board"'));
  assert.ok(count(mine, /data-testid="v3-pipeline-card"/gu) > 0);
  assert.ok(count(mine, /data-testid="v3-pipeline-card-owner"/gu) > 0, "в «Моих» ответственный назван");
  assert.equal(count(text(mine), /Ответственный: /gu), count(mine, /data-testid="v3-pipeline-card"/gu), "строка ответственного — на каждой карточке («Не назначен», если его нет)");
});

test("«Воронка продаж»: фото лида и чата «Неразобранного» стоят на карточках (29.12.2026), у остальных значок человека; без права на переписку доска прежняя", () => {
  const html = nextBoards.get("next-sales-photos");
  const cards = count(html, /data-testid="v3-pipeline-card"/gu) + count(html, /data-testid="v3-pipeline-unsorted-card"/gu);
  assert.equal(count(html, /data-testid="v3-contact-avatar"/gu), cards, "место под фото — у каждой карточки");
  assert.equal(count(html, /<img src="\/api\/v3\/inbox\/conversations\/99999999-5555-4555-8555-000000000101\/avatar\?v=/gu), 2, "у одного лида и у одного чата");
  assert.equal(count(nextBoards.get("next-sales-unsorted"), /data-testid="v3-contact-avatar"/gu), 0, "не положены — ни мест, ни картинок");
});

test("«Воронка продаж»: пустой поиск с фильтрами говорит об этом; лид из адреса под фильтрами — тоже; замка у этапа нет", async () => {
  const wording = await import("../src/lib/v3/wording.ts");
  assert.equal(wording.pipelineWords.noResults("QA", false), "По запросу «QA» лидов нет");
  assert.equal(wording.pipelineWords.noResults("QA", true), "По запросу «QA» с выбранными фильтрами лидов нет");
  assert.equal(wording.pipelineWords.resetSearch(true), "Сбросить поиск и фильтры");
  assert.ok(text(nextBoards.get("next-sales-lead-filtered")).includes(wording.pipelineWords.leadFiltered));
  // Нынешняя передача — запись в «Отчёте продаж» (миграции 174 и 181), этап она не проверяет: значка «условий» у «Лид квалифицирован» нет.
  assert.doesNotMatch(nextBoards.get("next-sales"), /Есть условия/u);
});

test("«Воронка продаж»: поиск с выбранным этапом не говорит «лидов нет», когда лид на другом этапе; «передан» не названо причиной пропавшего лида (настоящая страница)", async () => {
  const wording = await import("../src/lib/v3/wording.ts");
  assert.equal(wording.pipelineWords.noResultsInStage("QA", false), "На этом этапе по запросу «QA» лидов нет");
  assert.equal(wording.pipelineWords.noResultsInStage("QA", true), "На этом этапе по запросу «QA» с выбранными фильтрами лидов нет");
  assert.equal(wording.pipelineWords.showAllStages, "Показать все этапы");
  // Блок пустого поиска настоящей страницы: его слова и ссылки (`&amp;` в адресах разобран).
  const block = (name) => {
    const html = nextBoards.get(name);
    assert.ok(html, name);
    const at = html.indexOf('data-testid="v3-pipeline-no-results"');
    assert.ok(at > 0, `${name}: показано пустое состояние поиска`);
    assert.doesNotMatch(html, /data-testid="v3-pipeline-board"/u, `${name}: вместо колонок`);
    const part = html.slice(html.lastIndexOf("<div", at), html.indexOf("</div>", at) + 6);
    return { text: text(part), links: [...part.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gu)].map((match) => [text(match[2]), match[1].replace(/&amp;/gu, "&")]) };
  };
  const q = (word) => `q=${encodeURIComponent(word)}`;
  // Ревью 26.11.2026: `?stage=meeting_scheduled&q=Айжан` — «Айжан» есть на «Новых», а доска говорила «лидов нет». Ссылка сохраняет запрос и снимает этап.
  const other = block("next-sales-stage-search-other");
  assert.ok(other.text.startsWith("На этом этапе по запросу «Айжан» лидов нет "), other.text);
  assert.deepEqual(other.links, [["Показать все этапы", `/pipeline?${q("Айжан")}`], ["Сбросить поиск", "/pipeline?stage=meeting_scheduled"]]);
  // Срок, назначение и ответственный сохраняются в ссылке и названы в сообщении.
  const filtered = block("next-sales-stage-search-filtered");
  assert.ok(filtered.text.startsWith("На этом этапе по запросу «Айжан» с выбранными фильтрами лидов нет "), filtered.text);
  assert.deepEqual(filtered.links, [["Показать все этапы", `/pipeline?${q("Айжан")}&due=overdue`], ["Сбросить поиск и фильтры", "/pipeline"]], "сброс всего снимает и этап: он теперь среди фильтров");
  // Нигде никого нет: прежние слова и никакого «Показать все этапы».
  const nobody = block("next-sales-stage-search-nobody");
  assert.equal(nobody.text, "По запросу «Яблоко» лидов нет Сбросить поиск");
  assert.deepEqual(nobody.links, [["Сбросить поиск", "/pipeline?stage=meeting_scheduled"]]);
  // Совпал только переданный лид: «Все этапы» его не показывает, поэтому предлагаются «Переданы», а не «Показать все этапы».
  const handedTab = block("next-sales-stage-search-handed");
  assert.ok(handedTab.text.startsWith("На этом этапе по запросу «Алина» лидов нет "), handedTab.text);
  assert.deepEqual(handedTab.links, [["Найдены среди переданных", `/pipeline?stage=handed_off&${q("Алина")}`], ["Сбросить поиск", "/pipeline?stage=meeting_scheduled"]]);
  // «Все этапы»: прежние слова (этап не выбран) и вход в «Переданы».
  const handedAll = block("next-sales-search-handed");
  assert.ok(handedAll.text.startsWith("По запросу «Алина» лидов нет "), handedAll.text);
  assert.deepEqual(handedAll.links.map(([label]) => label), ["Найдены среди переданных", "Сбросить поиск"]);
  // `?lead=` на лида, которого в чтении нет: причины — закрыт или ссылка устарела; переданный лид на доске есть, его «передан» не называет.
  assert.doesNotMatch(wording.pipelineWords.leadMissing, /передан/u);
  const missing = nextBoards.get("next-sales-lead-missing");
  const missingAt = missing.indexOf('data-testid="v3-pipeline-lead-missing"');
  assert.ok(missingAt > 0, "строка о пропавшем лиде");
  const missingBlock = missing.slice(missing.lastIndexOf("<p", missingAt), missing.indexOf("</p>", missingAt) + 4);
  assert.equal(text(missingBlock), "Лид не найден на доске — возможно, закрыт или ссылка устарела. Закрытые");
  assert.match(missingBlock, /href="\/pipeline\?view=closed"/u);
});

test("«Воронка поступления» (04.12.2026): у каждой колонки цвет своего этапа, у карточки — точка цвета её колонки", () => {
  for (const name of ["next-admissions", "next-admissions-cn"]) {
    const html = nextBoards.get(name);
    const columns = [...html.matchAll(/<section[^>]*data-testid="v3-admissions-pipeline-column"[^>]*>/gu)].map(([tag]) => tag);
    assert.ok(columns.length > 0, `${name}: колонки есть`);
    for (const tag of columns) {
      const stage = /data-stage="([^"]+)"/u.exec(tag)?.[1];
      assert.equal(/data-stage-tone="([^"]+)"/u.exec(tag)?.[1], stage, `${name}: цвет колонки — её этап`);
    }
    assert.equal((html.match(/class="[^"]*v3-stage-band/gu) ?? []).length, columns.length + 1, `${name}: полоса у каждой колонки — и у «Успешно завершённых»`);
    // Карточка: точка цвета её колонки (этап так, как его показывает доска направления), без слов только для читалки.
    for (const [, columnStage, body] of html.matchAll(/data-testid="v3-admissions-pipeline-column" data-stage="([^"]+)"([\s\S]*?)(?=data-testid="v3-admissions-pipeline-column"|$)/gu)) {
      for (const [, cardTone] of body.matchAll(/data-stage-tone="([^"]+)" data-testid="v3-admissions-card-stage"/gu)) {
        assert.equal(cardTone, columnStage, `${name}: точка карточки — цвет колонки ${columnStage}`);
      }
    }
    assert.doesNotMatch(html, /Этап: /u, `${name}: точка ничего не говорит словами — этап назван колонкой`);
  }
  const board = nextBoards.get("next-admissions");
  assert.equal(count(board, /data-testid="v3-admissions-card-stage"/gu), count(board, /data-testid="v3-admissions-(?:pipeline|completed)-card"/gu), "точка у каждой карточки");
});

test("«Продажа добавлена»: кнопка называется по тому, куда ведёт, — «Открыть лида» или «Открыть дело»", () => {
  const lead = report.get("admin-saved-lead");
  assert.match(lead, /<a [^>]*href="\/profile\?id=90909090-5555-4555-8555-000000000005"[^>]*>Открыть лида<\/a>/u);
  assert.doesNotMatch(lead, />Открыть дело<\/a>/u);
  assert.match(report.get("admin-saved-case"), /<a [^>]*href="\/profile\?case=15151515-5555-4555-8555-000000000001"[^>]*>Открыть дело<\/a>/u);
});
