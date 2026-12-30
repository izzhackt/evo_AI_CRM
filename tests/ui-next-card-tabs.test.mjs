// «Новый вид» (решение владельца 27.10.2026), поток «card-tabs»: вкладки карточки лида и дела кроме «Обзора» - «Документы»,
// «Договор и оплата», «Вузы и программы», «Анкета», «История» - и закрытый лид. Разметку даёт НАСТОЯЩАЯ сборка страницы на
// синтетических данных (tests/e2e/card-tabs-next-static-render.cjs, отдельные node-процессы): `--json` - вкладка в новом и в прежнем
// виде, `--page-json` - настоящий `page.tsx` в четырёх режимах переключателя. Границы включения, размеры файлов, ленивая загрузка и
// «прежний вид не тронут» - по исходникам. Это не живая проверка данных: чтения, права и команды те же, их проверяют прежние тесты.
// Снимки, фокус, 44 px, панели и доступность - тот же стенд с --screenshots (Chromium).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const harness = (flag, ...more) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("./e2e/card-tabs-next-static-render.cjs", import.meta.url)), flag, ...more],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
const pages = new Map(harness("--json").map((surface) => [surface.name, surface]));
const realPages = new Map(harness("--page-json").map((surface) => [surface.name, surface.html]));
const next = (name) => pages.get(name)?.html ?? assert.fail(`нет сценария ${name}`);
const real = (name, mode) => realPages.get(`${name}:${mode}`) ?? assert.fail(`нет страницы ${name}:${mode}`);
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/&#x27;/gu, "'").replace(/\s+/gu, " ").trim();
const count = (html, pattern) => [...html.matchAll(pattern)].length;

const NEW_DIR = "src/components/staff/profile/next/tabs";
const NEW_FILES = [...readdirSync(new URL(`../${NEW_DIR}`, import.meta.url)).map((name) => `${NEW_DIR}/${name}`),
  "src/components/staff/profile/next/MoreSheet.tsx", "src/components/staff/profile/next/MoreSheetImpl.tsx", "src/components/kit/card-classes.ts", "src/components/staff/profile/money-panels.ts"];
const CASE_TABS = ["docs-all", "docs-empty", "docs-preview", "money-same", "money-kgs", "money-cross", "money-empty", "route-four", "route-empty", "anketa-full", "anketa-simple", "history-long", "history-short", "history-forbidden", "history-removed", "history-removed-nodocs"];

test("сценарии собираются: шестнадцать вкладок дела, три вкладки лида и закрытый лид; каждый — в новом виде", () => {
  for (const name of [...CASE_TABS, "lead-money-gate", "lead-anketa", "lead-history", "lead-closed"]) {
    assert.ok(next(name).length > 500, name);
  }
  assert.equal(pages.size, 20);
});

test("«Документы»: карточка «Чек-лист» (прогресс, «Документ», формат загрузки за «?») и по карточке на группу; прежний вид — прежний список", () => {
  const html = next("docs-all");
  assert.match(html, /data-testid="v3-documents-checklist"/u);
  assert.equal(count(html, /data-testid="v3-documents-group"/gu), 2, "две группы — две карточки");
  assert.match(html, /<h3 class="t-section[^"]*">Чек-лист<\/h3>/u);
  assert.match(html, /aria-label="Пояснение: Чек-лист"/u);
  assert.ok(!text(html).includes("Загрузка: PDF"), "формат загрузки не на экране");
  assert.match(text(html), /2 из 9 принято/u);
  assert.doesNotMatch(html, /Документы по состоянию/u, "фильтра по состоянию нет: один список");
  assert.match(html, /data-testid="v3-document-add-toggle"/u);
  assert.equal(count(html, /data-testid="v3-document-item"/gu), 9, "девять пунктов чек-листа, как в «9 принято»");
  assert.doesNotMatch(html, /data-testid="v3-removed-document-history"|История удалённых пунктов/u, "убранные пункты — в «Истории» дела, не здесь");
  assert.doesNotMatch(html, /data-testid="document-recognition"/u, "истории распознавания на вкладке нет");
  // Пустое и закрытое остаются словами на виду.
  assert.match(text(next("docs-empty")), /Чек-лист пока пуст\./u);
  assert.match(text(next("docs-preview")), /В режиме этой роли документы доступны только для просмотра\./u);
  assert.equal(count(next("docs-empty"), /data-testid="v3-documents-group"/gu), 0);
});

test("«Оплата»: одна карточка — сводка с полосой, договор строкой, общий список оплат и графика; стоп и валюты на виду", () => {
  const html = next("money-cross");
  const card = html.slice(html.indexOf('data-testid="v3-case-agreement"'), html.indexOf('id="money-obligations"'));
  assert.equal(count(html, /data-testid="v3-case-agreement"/gu), 1, "одна карточка оплаты");
  assert.match(card, /<h2[^>]*>Оплата<\/h2>/u);
  assert.match(card, /data-testid="v3-case-money-more"/u, "«⋯» — в шапке карточки");
  assert.match(card, /data-testid="v3-case-payment-add"/u, "«+ Платёж» вместо двух кнопок");
  assert.doesNotMatch(text(card), /Записать оплату|Добавить платёж|График платежей|Договор и оплата/u);
  // Суммы без нулевых копеек; разные валюты не пересчитываются.
  assert.match(text(card), /30 000 KGS/u);
  assert.doesNotMatch(text(card), /,00 /u);
  assert.match(text(card), /dogovor-sydykova-2026\.pdf/u);
  assert.match(text(card), /18\.09/u);
  assert.match(text(card), /по траншам, без пересчёта валют/u);
  assert.match(text(card), /с учётом возвратов/u);
  assert.doesNotMatch(card, /role="progressbar"/u, "полосы нет, пока валюты разные");
  assert.match(card, /data-testid="v3-case-money-stop"/u, "финансовый стоп на виду");
  assert.match(text(card), /стоп активен.*Второй платёж просрочен/u);
  assert.match(card, /data-testid="v3-case-agreement-tranches"/u);
  assert.match(card, /data-testid="v3-case-agreement-payment"/u);
  assert.match(text(card), /Оплачено/u);
  assert.match(text(card), /Возврат/u);
  assert.match(text(card), /Ожидается|Просрочено/u);
  assert.match(html, /<section aria-label="Договор и оплата" data-case-money="" data-testid="v3-profile-contract-workspace" data-student-case-id="[^"]+" class="@container grid min-w-0 grid-cols-1 gap-4">/u);
  assert.doesNotMatch(html, /<header class="flex min-h-12 items-center justify-between gap-3 border-b border-border/u, "прежней шапки листа нет");
  assert.equal(count(html, /<section id="money-[a-z]+" data-money-panel="" hidden=""/gu), 5, "подготовка договора, обязательства, стопы, операции, служебные сведения");
  assert.match(html, /<section id="money-obligations" data-money-panel="" hidden="" aria-labelledby="money-obligations-title" class="scroll-mt-20 rounded-card border border-border bg-card px-5 py-3">/u);
  assert.match(html, /aria-label="Пояснение: Обязательства"/u, "пояснение панели — за «?»");
  assert.ok(!text(html).includes("Услуги EVO и другие расходы по делу"), "и не на экране");
  const same = next("money-same");
  assert.match(same, /role="progressbar"/u, "одна валюта — полоса оплаченного");
  assert.match(text(same), /Прежние версии · 1/u);
  assert.match(same, /data-testid="v3-case-money-history"/u);
  assert.match(text(same), /Просрочено/u);
  assert.match(text(same), /Отметить оплату/u);
  assert.match(text(same), /Загрузить чек/u);
  assert.match(text(next("money-empty")), /не загружен/u);
  assert.match(text(next("money-empty")), /Графика нет\./u);
  assert.match(text(next("money-empty")), /Загрузить/u);
});

test("«Оплата» с курсом EVO: рядом с суммами сводки и каждой строки — примерная сумма в сомах; без курса её нет", () => {
  const hints = (html) => [...html.matchAll(/data-kgs-hint="">([^<]+)</gu)].map((match) => match[1].replace(/\s/gu, " "));
  assert.deepEqual(hints(next("money-kgs")), ["≈ 131 250 сом", "≈ 52 500 сом", "≈ 78 750 сом", "≈ 35 000 сом", "≈ 17 500 сом", "≈ 78 750 сом"],
    "стоимость, оплачено, остаток и три строки таблицы");
  assert.deepEqual(hints(next("money-same")), []);
});

test("«Оплата»: «Запланирован» не подставляет срок, «Уже оплачен» начинает с сегодняшнего дня (подставленный срок завтра стал бы просрочкой)", () => {
  const desk = read("src/components/staff/profile/PaymentDesk.tsx");
  assert.match(desk, /const \[due, setDue\] = useState\(""\);/u, "срок планируемого платежа начинается пустым, как на main");
  assert.match(desk, /const \[day, setDay\] = useState\(desk\.today\);/u, "день оплаты - сегодня");
  assert.match(desk, /<input name="due_on" type="date" value=\{due\} onChange=\{\(event\) => setDue\(event\.target\.value\)\}/u, "поле срока читает свою величину, а не день оплаты");
  // Само значение, которое уходит в действие, проверяет клиентская часть стенда (tests/e2e/card-tabs-payment-client.cjs): пустой `due_on`.
});

test("«Оплата»: блоки карточки стоят через зазор (`grid gap-3`), а имена файлов чеков переносятся (`break-all`)", () => {
  const html = next("money-same");
  const body = html.slice(html.indexOf('data-testid="v3-case-agreement"'));
  assert.match(body.slice(body.indexOf('data-slot="card-content"'), body.indexOf('data-slot="card-content"') + 120), /class="[^"]*\bgrid grid-cols-1 gap-3\b/u, "тело карточки — сетка с зазором: таблица не липнет к договору, чекам и стопу");
  assert.match(html, /<div data-testid="v3-case-agreement-payment" class="empty:hidden">/u, "пустое место формы не добавляет зазор");
  const links = [...html.matchAll(/<a class="([^"]*)" href="\/api\/v2\/payment-receipt-files\//gu)].map((match) => match[1]);
  assert.ok(links.length >= 1);
  for (const classes of links) assert.match(classes, /\bbreak-all\b/u, "длинное имя файла чека не уходит за карточку на телефоне");
});

test("«Оплата»: «⋯» строки — меню из `ui/dropdown-menu` (Esc и щелчок мимо закрывают, открыто одно), а не раскрытие `<details>`", () => {
  const html = next("money-same");
  const rows = html.slice(html.indexOf('data-testid="v3-case-agreement-tranches"'));
  const list = rows.slice(rows.indexOf("<ul"), rows.indexOf("</ul>"));
  assert.doesNotMatch(list, /<details|<summary/u);
  const triggers = [...list.matchAll(/<button[^>]*aria-label="Действия со строкой: [^"]+"[^>]*>/gu)].map((match) => match[0]);
  assert.equal(triggers.length, 3, "«⋯» у ещё не оплаченного платежа и у каждой из двух оплат закрытого («Удалить» у каждой строки)");
  assert.equal(new Set(triggers.map((trigger) => trigger.match(/aria-label="([^"]+)"/u)[1])).size, 3, "имена не повторяются");
  assert.ok(triggers.some((trigger) => /Действия со строкой: Первый платёж/u.test(trigger)) && triggers.some((trigger) => /Действия со строкой: Второй платёж/u.test(trigger)));
  for (const trigger of triggers) assert.match(trigger, /aria-haspopup="menu"/u);
  const table = read("src/components/staff/profile/PaymentTable.tsx");
  assert.match(table, /from "@\/components\/ui\/dropdown-menu"/u);
  // Пункт, который открывает форму или правку, отдаёт ей фокус, когда меню закроется (Radix иначе вернул бы его на «⋯»); что поле суммы
  // в фокусе и на экране, проверяет клиентская часть стенда (tests/e2e/card-tabs-payment-client.cjs).
  assert.match(table, /onCloseAutoFocus=\{handOverFocus\}/u);
});

test("«Вузы и программы»: список вузов — одна карточка с кнопками добавления у заголовка, «вуза нет в каталоге» за «?», пакеты партнёру — карточка-раскрытие", () => {
  const html = next("route-four");
  assert.match(html, /<div[^>]*class="[^"]*@container\/unis"[^>]*id="applications"[^>]*data-testid="v3-profile-admissions-workspace"|id="applications"/u);
  assert.equal(count(html, /data-testid="v3-profile-application"/gu), 4);
  assert.match(html, /aria-label="Пояснение: Добавить вручную"/u);
  assert.ok(!text(html).includes("Вуза нет в каталоге?"), "подводка не на экране");
  assert.match(html, /<details class="group scroll-mt-4 rounded-card border border-border bg-card px-5" id="partner-packets"/u);
  assert.match(html, /data-testid="v3-profile-admissions-list"/u, "список — прежний, без своего заголовка");
  assert.equal(count(html, /<h2 id="applications-title"/gu), 0);
  assert.match(text(next("route-empty")), /Вузов пока нет\./u);
});

test("«Анкета»: ответы анкеты данными («требуют проверки» за «?»), форма проверки полей в карточках, «Другие сведения» кнопкой с панелью", () => {
  const html = next("anketa-full");
  assert.match(html, /data-testid="v3-anketa-answers"/u);
  assert.match(html, /aria-label="Пояснение: Заполнено студентом"/u);
  assert.ok(!text(html).includes("Сведения требуют проверки"), "пояснение не на экране");
  assert.match(text(html), /Отправлено 20 августа 2026 г\./u);
  assert.match(text(html), /Имя и фамилия Айдана Сыдыкова/u);
  assert.match(html, /<section aria-labelledby="student-profile-fields-title"[^>]*class="grid min-w-0 grid-cols-1 gap-4"/u, "форма проверки — прежняя, карточками");
  assert.equal(count(html, /id="student-profile-fields-title"/gu), 1);
  assert.match(html, /data-testid="v3-anketa-other-open"[^>]*>Другие сведения дела</u, "прочее — кнопкой с панелью");
  assert.ok(!text(html).includes("Дата рождения 12.04.2008"), "содержимое панели не на странице");
  assert.match(text(html), /Подтверждено 4 из 61/u);
  // Без формы полей «Другие сведения» — карточкой, а итог квалификации на месте.
  const simple = next("anketa-simple");
  assert.match(simple, /data-testid="v3-anketa-other-card"/u);
  assert.match(text(simple), /Квалифицирован: 11 класс/u);
  assert.match(text(simple), /Дата рождения 12\.04\.2008/u);
  assert.doesNotMatch(simple, /v3-anketa-other-open/u);
});

/** Строки хронологии «Истории» дела по порядку: вид строки, слова (без «кто») и подпись «кто». */
function historyRows(html) {
  const list = html.slice(html.indexOf('data-testid="v3-history-list"'));
  // Строка кончается там, где начинается следующая: внутри строки убранного пункта есть свои `<li>` версий файла.
  const rows = list.slice(0, list.indexOf("</ol>", list.lastIndexOf('data-testid="v3-history-item"'))).split(/(?=<li [^>]*data-testid="v3-history-item")/u).slice(1);
  return rows.map((row) => ({
    kind: row.match(/data-kind="(\w+)"/u)[1], row,
    words: text(row.replace(/<div [^>]*data-testid="v3-history-removed"[\s\S]*$/u, "").replace(/<p [^>]*data-testid="v3-history-by"[\s\S]*?<\/p>/u, "").replace(/<time [\s\S]*?<\/time>/u, "")),
    by: text(row.match(/data-testid="v3-history-by"[^>]*>([\s\S]*?)<\/p>/u)?.[1] ?? ""),
    at: row.match(/<time dateTime="([^"]+)"/u)?.[1] ?? null,
  }));
}

test("«История» дела: одна хронология — заметки, события журнала и последнее сообщение в одном списке, новое сверху", () => {
  const html = next("history-long");
  assert.equal(count(html, /data-testid="v3-history-list"/gu), 1, "один список");
  assert.doesNotMatch(html, /data-testid="v3-history-event"|v3-history-events"[^>]*>[\s\S]*Что происходило/u, "прежних строк журнала нет");
  // Десять строк страницы видно, остальные две — в панели «Ещё 2» (её строки в разметку страницы не идут).
  assert.match(html, /data-testid="v3-history-overflow"[^>]*>Ещё 2</u);
  assert.match(html, /aria-label="Ещё 2 в истории"/u);
  assert.doesNotMatch(html, /v3-history-overflow-items/u);
  const rows = historyRows(html);
  assert.deepEqual([...new Set(rows.map((row) => row.kind))].sort(), ["chat", "event", "note"], "переписка, журнал и заметки вместе");
  assert.equal(rows.length, 10, "из 12 строк (переписка 1 + заметки 2 + девять событий с моментом) на странице первые 10");
  const moments = rows.map((row) => Date.parse(row.at));
  assert.deepEqual([...moments].sort((x, y) => y - x), moments, "новое сверху: время строк не растёт");
  // Заметки лежат среди событий, а не отдельным блоком: между двумя заметками этого сценария есть события журнала.
  const noteAt = rows.map((row, index) => row.kind === "note" ? index : -1).filter((index) => index >= 0);
  assert.ok(rows.slice(noteAt[0], noteAt[1]).some((row) => row.kind === "event"), "заметки и события перемешаны по времени");
  const note = rows.find((row) => row.kind === "note");
  assert.equal(note.words, "Семья просит держать в курсе по стипендии.");
  assert.equal(note.by, "Айгүл Осмонова", "у заметки — её автор");
  // Источник справа остаётся данными профиля.
  assert.match(text(html), /Источник Откуда сайт Появился 01\.09\.2026 Передан 30\.08 06:00/u);
  // Журнал длиннее страницы: «Более ранние» ведёт по курсорам в адресе.
  assert.match(html, /<nav aria-label="Страницы истории"[^>]*>[\s\S]*Более ранние[\s\S]*<\/nav>/u);
  assert.match(html, /href="\/profile\?case=cccccccc-2222-4222-8222-000000000001&amp;tab=history&amp;activity_before_at=[^"]+&amp;activity_before_id=[^"]+"/u);
  assert.equal(count(next("history-short"), /data-testid="v3-history-item"/gu), 6);
  assert.doesNotMatch(next("history-short"), /Более ранние/u, "короткий журнал — без листания");
});

test("«История» дела: решение по документу — словами с названием и временем, автор — под строкой; без права на документы строки документа нет", () => {
  const rows = historyRows(next("history-long"));
  const document = rows.find((row) => row.words.startsWith("Загранпаспорт"));
  assert.ok(document, "строка документа");
  assert.equal(document.words, "Загранпаспорт — принят");
  assert.equal(document.at, "2026-09-17T08:00:00.000Z", "время — из деталей документа, а не пустое «когда»");
  assert.equal(document.by, "Эрмек Токтосунов");
  assert.match(document.row, /<time dateTime="2026-09-17T08:00:00\.000Z"[^>]*>17\.09 14:00<\/time>/u);
  // Событие документа без названия, времени и автора (читатель без права на документы) в хронологии не ставится.
  assert.equal(rows.filter((row) => /документ/iu.test(row.words) || /Загранпаспорт/u.test(row.words)).length, 1, "ровно одна строка документа");
  assert.equal(rows.filter((row) => row.at === null).length, 0, "у каждой строки есть момент");
  // Автор события: сотрудник — именем, студент и автоматика — словом.
  assert.equal(rows.find((row) => row.words.startsWith("Следующий шаг изменён")).by, "Эрмек Токтосунов · Изменено: срок");
  assert.ok(rows.some((row) => row.by === "Система"), "автоматика — «Система»");
  assert.equal(rows.find((row) => row.words.startsWith("Статус заявки изменён")).by, "Студент");
  // Запись каждого сообщения — не событие: переписку представляет её последнее сообщение со ссылкой «Переписка».
  const chat = rows.filter((row) => row.kind === "chat");
  assert.equal(chat.length, 1);
  assert.match(chat[0].row, /<a [^>]*href="\/messages\?case=cccccccc-2222-4222-8222-000000000001">Переписка<\/a>/u);
});

test("«История» дела: заметка пишется сверху списка; в просмотре роли поля нет; журнал закрыт — сказано словами, заметки остаются", () => {
  const composer = /data-testid="v3-lead-note-composer"/u;
  const html = next("history-long");
  assert.match(html, composer);
  assert.ok(html.indexOf('data-testid="v3-lead-note-composer"') < html.indexOf('data-testid="v3-history-list"'), "поле — над хронологией");
  assert.match(html, /<input type="hidden" name="student_case_id" value="cccccccc-2222-4222-8222-000000000001"\/>/u, "заметка пишется в это дело");
  // Просмотр роли ничего не пишет: страница целиком у администратора в режиме просмотра роли.
  for (const mode of ["preview-cookie", "preview-no-cookie"]) {
    const page = real("history-long", mode);
    assert.doesNotMatch(page, composer, `${mode}: поля заметки нет`);
    assert.equal(historyRows(page).filter((row) => row.kind === "note").length, 2, `${mode}: заметки читаются`);
  }
  for (const mode of ["admin-cookie", "staff-cookie"]) assert.match(real("history-long", mode), composer, `${mode}: поле заметки есть`);
  // Страница целиком читает журнал и заметки той же вкладки: строка документа и «Система» доходят до экрана.
  const wholePage = historyRows(real("history-long", "admin-cookie"));
  assert.ok(wholePage.some((row) => row.words === "Загранпаспорт — принят" && row.by === "Эрмек Токтосунов"));
  assert.ok(wholePage.some((row) => row.by === "Система"));
  const forbidden = next("history-forbidden");
  assert.match(forbidden, /data-testid="v3-history-forbidden">Нет доступа к журналу этого дела\.<\/p>/u);
  assert.equal(count(forbidden, /data-kind="event"/gu), 0, "событий нет");
  assert.equal(historyRows(forbidden).filter((row) => row.kind === "note").length, 2, "заметки остаются");
  assert.match(real("history-forbidden", "admin-cookie"), /data-testid="v3-history-forbidden"/u);
  assert.doesNotMatch(next("history-long"), /v3-history-forbidden/u);
});

test("«История» дела: убранный пункт документов — строка «Удалён пункт» с временем, автором, причиной и файлами; без права на документы её нет", () => {
  const html = next("history-removed");
  const removed = historyRows(html).find((row) => row.words === "Удалён пункт „Скан из amoCRM“");
  assert.ok(removed, "строка удаления в хронологии");
  assert.equal(removed.at, "2026-09-23T07:00:00.000Z");
  assert.equal(removed.by, "Эрмек Токтосунов");
  assert.match(removed.row, /data-testid="v3-history-removed"[\s\S]*Причина: Отмечено как не нужное при разборе файлов/u);
  assert.match(removed.row, /scan-01\.pdf · версия 1/u);
  assert.match(removed.row, /<button[^>]*>Просмотреть<\/button>/u, "просмотр файла");
  assert.match(removed.row, /<a href="\/api\/v2\/document-versions\/16161616-[^"]+\/download"[^>]*data-testid="v3-removed-document-download"[^>]*>Скачать<\/a>/u);
  // Читатель без права на документы: событие приходит без времени, названия и автора, и убранных пунктов в деле ему не читается.
  const hidden = next("history-removed-nodocs");
  assert.doesNotMatch(hidden, /Удалён пункт|Скан из amoCRM|scan-01\.pdf|v3-history-removed|v3-removed-document/u);
  assert.ok(historyRows(hidden).length > 0, "остальная история на месте");
});

test("«История» лида-студента без хронологии дела — прежний журнал: десять событий на странице, остальные — «Ещё N»", () => {
  const html = next("lead-history");
  assert.equal(count(html, /data-testid="v3-history-event"/gu), 10);
  assert.match(html, /data-testid="v3-history-overflow"[^>]*>Ещё 2</u);
  assert.match(html, /aria-label="Ещё 2 в истории"/u);
  assert.doesNotMatch(html, /v3-history-overflow-items/u, "строки панели — не на странице");
  assert.doesNotMatch(html, /v3-lead-note-composer/u, "заметок в этой «Истории» нет");
  assert.match(html, /<nav aria-label="Страницы истории"[^>]*>[\s\S]*Более ранние события/u);
});

test("вкладки лида: у лида без дела «Договор и оплата» — кнопка на карточке; закрытый лид — одна карточка со словом «Лид закрыт» и командой «Вернуть в работу»", () => {
  // Вкладки нет (26.12.2026): старый адрес `?tab=money` открывает карточку, подтверждение — панелью у «Договор».
  const gate = next("lead-money-gate");
  assert.doesNotMatch(gate, /data-testid="v3-lead-gate"/u);
  assert.match(gate, /data-testid="v3-lead-payment"[^>]*>Подтвердить договор и оплату</u);
  const closed = next("lead-closed");
  assert.match(closed, /data-testid="v3-lead-closed-card"/u);
  assert.match(text(closed), /Лид закрыт \? · Не отвечает · 20\.09\.2026 Вернуть в работу/u);
  assert.match(text(closed), /Этап Недозвон Ответственный Санжар Эскизов Закрыл Санжар Эскизов/u);
  assert.match(closed, /aria-label="Пояснение: Лид закрыт"/u);
  assert.ok(!text(closed).includes("Контакты и история вернутся"), "пояснение — за «?»");
});

test("каждая вкладка — карточки без вложенных, не больше четырёх данных в строке сводки, один h1", () => {
  for (const name of [...CASE_TABS, "lead-money-gate", "lead-anketa", "lead-history", "lead-closed"]) {
    const html = next(name);
    assert.equal(count(html, /<h1 /gu), 1, `${name}: один h1`);
    assert.doesNotMatch(html, /<aside/u, name);
    for (const block of html.split('data-slot="key-facts"').slice(1)) {
      const facts = count(block.slice(0, block.indexOf("</dl>")), /<dt /gu);
      if (!name.startsWith("anketa-")) assert.ok(facts <= 4, `${name}: ${facts} данных в блоке`);
    }
  }
});

/* ---------------------------------------------------------------- правки после проверки раскладки (27.10.2026) */

const headerOf = (html, testId) => {
  const card = html.slice(html.indexOf(`data-testid="${testId}"`));
  return card.slice(card.indexOf('data-slot="card-header"'), card.indexOf('data-slot="card-content"'));
};
const levels = (html) => [...html.matchAll(/<h([1-6])[\s>]/gu)].map((match) => Number(match[1]));

test("шапки карточек: дата анкеты не в действиях шапки, кнопки «Вузов» переносятся под заголовок, а не сжимают его в столбец", () => {
  const answers = headerOf(next("anketa-full"), "v3-anketa-answers");
  assert.ok(answers.length > 50, "шапка карточки «Заполнено студентом» найдена");
  assert.doesNotMatch(answers, /Отправлено|data-slot="card-action"/u, "у шапки нет действий: дата не занимает клетку заголовка");
  assert.match(next("anketa-full"), /<p class="t-meta text-fg-3" data-testid="v3-anketa-submitted">Отправлено 20 августа 2026 г\.<\/p>/u, "дата — первой строкой тела карточки");
  const route = headerOf(next("route-four"), "v3-profile-admissions-workspace");
  const tokens = (header) => (header.match(/data-slot="card-header" class="([^"]+)"/u)?.[1] ?? assert.fail("шапка карточки")).split(" ");
  assert.ok(tokens(route).includes("flex") && tokens(route).includes("flex-wrap"), "шапка списка вузов переносится строкой, как прежняя");
  assert.ok(!tokens(route).includes("grid"), "и не сетка с колонкой `auto` под кнопки");
  assert.match(route, /data-slot="card-action" class="[^"]*\bml-auto\b/u, "кнопки прижаты вправо, когда помещаются");
  // Общая карточка по умолчанию та же: сетка «заголовок — действия».
  assert.ok(tokens(headerOf(next("money-same"), "v3-case-agreement")).includes("grid"));
  assert.match(read(`${NEW_DIR}/RouteNext.tsx`), /<NamedCard[^>]*\bwrapActions\b/u);
});

test("причина финансового стопа: на узкой карточке своей строкой под значком и «Стопы», на широкой — в одной строке", () => {
  const stop = next("money-cross");
  const reason = stop.match(/<span class="([^"]+)" data-testid="v3-case-money-stop-reason">Второй платёж просрочен/u)?.[1] ?? assert.fail("причина стопа");
  for (const token of ["order-last", "basis-full", "@lg:order-none", "@lg:flex-1", "@lg:basis-0"]) assert.ok(reason.split(" ").includes(token), `причина стопа: ${token}`);
  assert.ok(!reason.split(" ").includes("flex-1") && !reason.split(" ").includes("basis-0"), "на узкой карточке нет `flex-1` с нулевой основой (из-за неё она 1-2 слова в колонке)");
  assert.match(text(stop), /стоп активен.*Второй платёж просрочен/u, "причина и значок по-прежнему на виду");
});

test("«Анкета»: у лида карточка называется «Сведения о лиде» (дела нет), у дела без ответов анкеты — «Сведения дела»; «Другие» — только рядом с формой или ответами", () => {
  const lead = next("lead-anketa");
  assert.match(lead, /<h2[^>]*>Сведения о лиде<\/h2>/u);
  assert.doesNotMatch(text(lead), /сведения дела/iu, "у лида нет дела");
  assert.match(text(lead), /Человек.*Что выяснили при квалификации/u, "содержимое то же");
  assert.match(next("anketa-simple"), /<h2[^>]*>Сведения дела<\/h2>/u);
  assert.doesNotMatch(next("anketa-simple"), /Другие сведения дела/u);
  assert.match(next("anketa-full"), /data-testid="v3-anketa-other-open"[^>]*>Другие сведения дела</u, "рядом с формой и ответами — «Другие сведения дела»");
  const source = read(`${NEW_DIR}/AnketaNext.tsx`);
  assert.match(source, /Сведения о лиде/u);
});

test("«Договор и оплата»: заголовок открытой панели «⋯» — `h2`, как у соседних карточек; вложенный «Передача в поступление» — `h3`; прежний лист — `h3` и `h4`", () => {
  for (const name of ["money-same", "money-cross", "money-empty"]) {
    const html = next(name);
    const panels = [...html.matchAll(/<(h\d) id="money-[a-z-]+-title" tabindex="-1" data-money-panel-heading=""/gu)].map((match) => match[1]);
    assert.ok(panels.length >= 4, `${name}: панели`);
    assert.ok(panels.every((tag) => tag === "h2"), `${name}: заголовки панелей ${panels}`);
    assert.match(html, /<h3 id="money-service-handoff"[^>]*>Передача в поступление<\/h3>/u, `${name}: вложенный заголовок на уровень ниже панели`);
    const order = levels(html);
    assert.deepEqual(order.filter((level, index) => index > 0 && level - order[index - 1] > 1), [], `${name}: уровни заголовков не перескакивают ${order}`);
  }
});

test("«Файлы анкеты»: заголовок карточки того же размера, что у соседних карточек (16/24, 600); прежний вид — прежний `h4`", () => {
  assert.match(next("anketa-full"), /<h3 class="text-base font-semibold leading-6 text-fg">Файлы анкеты<\/h3>/u);
  // Размер «t-section» из таблицы стилей: 16/24/600 — ровно то, что дают `text-base leading-6 font-semibold`.
  const css = read("src/app/(staff)/staff.css");
  assert.match(css, /--type-section: 16px;/u);
  assert.match(css, /--type-section-leading: 24px;/u);
});

/* ---------------------------------------------------------------- страница целиком: переключатель */

const DOCS_NEW = /data-testid="v3-documents-checklist"/u;
const MARKERS = {
  "docs-all": [DOCS_NEW, /data-testid="v3-case-documents"/u],
  "money-same": [/data-testid="v3-case-money-actions"/u, /data-testid="v3-case-money-more"/u],
  "route-four": [/id="applications"/u, /data-testid="v3-profile-admissions-list"/u],
  "anketa-full": [/data-testid="v3-anketa-answers"/u, /id="student-profile-fields-title"/u],
  "history-long": [/data-testid="v3-history-events"/u, /data-testid="v3-history-source"/u],
  "lead-closed": [/data-testid="v3-lead-closed-card"/u, /data-testid="v3-lead-closed"/u],
};
const NEW_ONLY = {
  "docs-all": DOCS_NEW, "money-same": /data-testid="v3-case-money-actions"/u, "route-four": /data-testid="v3-profile-admissions-list"/u,
  "anketa-full": /data-testid="v3-anketa-answers"/u, "history-long": /data-testid="v3-history-events"/u, "lead-closed": /data-testid="v3-lead-closed-card"/u,
};

test("страница `/profile`: новый вид вкладок — у каждой роли (администратор, сотрудник, просмотр роли), cookie больше нет (#1327)", () => {
  const names = [...new Set([...realPages.keys()].map((key) => key.split(":")[0]))];
  assert.equal(names.length, 19, "шестнадцать вкладок дела, закрытый лид и два лида на разных этапах");
  for (const name of Object.keys(MARKERS)) {
    for (const mode of ["admin-cookie", "admin-no-cookie", "staff-cookie", "staff-no-cookie", "preview-cookie", "preview-no-cookie"]) {
      const page = real(name, mode);
      assert.match(page, /data-testid="v3-profile-next"/u, `${name}/${mode}: рамка нового вида`);
      // Закрытый лид: у сотрудника без права «Продажи» чтения закрытых нет — «не найден» в новой рамке.
      if (name === "lead-closed" && !mode.startsWith("admin")) continue;
      assert.match(page, NEW_ONLY[name], `${name}/${mode}: вкладка в новом виде`);
    }
  }
  assert.match(text(real("lead-closed", "staff-cookie")), /Профиль не найден или недоступен вам\./u);
  assert.match(text(real("lead-closed", "admin-no-cookie")), /Лид закрыт|Вернуть в работу|закрыт/u);
});

test("страница лида: этап у имени предлагает этапы воронки по порядку (25.12.2026: «Связались» убран)", () => {
  const offered = (name) => [...real(name, "admin-cookie").match(/<select[^>]*aria-label="Этап"[\s\S]*?<\/select>/u)[0].matchAll(/<option value="([^"]+)"/gu)].map((option) => option[1]);
  const funnel = ["new", "no_answer", "qualified", "region", "meeting_scheduled", "meeting_completed", "meeting_no_show", "potential", "partnership"];
  assert.deepEqual(offered("lead-step-potential"), funnel);
  assert.deepEqual(offered("lead-step-early"), funnel);
});

/* ---------------------------------------------------------------- исходники */

test("прежний адрес EVO Docs `?section=docs&case=…&tab=…` (и с `returnTo` на список EVO Docs) открывает ту же карточку, что и без `section`; возврат — «Студенты», слов «EVO Docs» нет (17.11.2026)", () => {
  const retired = (params) => new Map(harness("--page-json", "--page-params", JSON.stringify(params)).map((surface) => [surface.name, surface.html]));
  const section = retired({ section: "docs" });
  const withReturn = retired({ section: "docs", returnTo: "/profile?section=docs&view=review" });
  assert.equal(section.size, realPages.size);
  for (const mode of ["admin-cookie", "staff-cookie", "preview-cookie"]) {
    for (const tab of ["docs-all", "route-four", "anketa-full"]) {
      const plain = real(tab, mode);
      assert.equal(section.get(`${tab}:${mode}`), plain, `${tab}/${mode}: с \`section=docs\` та же карточка, байт в байт`);
      // Возврат со списка EVO Docs непринятый: ссылка «Студенты» ведёт на обычный список, а вкладки не несут ни `section`, ни `returnTo`.
      const page = withReturn.get(`${tab}:${mode}`);
      assert.equal(page, plain, `${tab}/${mode}: возврат на прежний список EVO Docs не принимается — карточка та же`);
      assert.doesNotMatch(page, /EVO Docs|section=docs|returnTo=/u, `${tab}/${mode}`);
      assert.match(page, /<a [^>]*href="\/profile"[^>]*>(?:<svg[^>]*>[\s\S]*?<\/svg>)?\s*Студенты<\/a>/u, `${tab}/${mode}: «Студенты» — возврат к обычному списку`);
    }
  }
});

test("«Новый вид» страницы единственный (#1327); закрытый лид и «не найден» всегда берут новую рамку", () => {
  const source = read("src/app/(staff)/profile/page.tsx");
  assert.doesNotMatch(source, /isNextUi/u);
  assert.match(source, /const nextCard = nextParts !== null \|\| closedLead !== null \|\| invalidIdentityShape \|\| missing;/u);
  assert.match(source, /<ClosedLeadNext row=\{closedLead\} readOnly=\{isStaffPreview\(actor\)\} \/>/u);
  assert.doesNotMatch(source, /<ClosedLeadView/u);
  assert.match(source, /invalidIdentityShape \|\| missing \? \(\s*<EmptyState/u);
  assert.match(source, /nextUi=\{nextParts !== null\} \/> : undefined\}/u, "вкладка «Вузы и программы» получает признак того же решения");
  // Чтения те же: в странице не добавилось ни одного `read*`.
  const reads = [...source.matchAll(/\b(read[A-Z]\w+)\(/gu)].map((match) => match[1]);
  assert.ok(!reads.some((name) => /Next|Tab/u.test(name)), "чтений нового вида в странице нет");
  const profile = read("src/components/staff/profile/Profile.tsx");
  assert.match(profile, /nextUi=\{nextUi\}/u);
  assert.match(profile, /<Anketa profile=\{profile\} draft=\{draft\} nextUi=\{nextUi\}/u);
  assert.match(profile, /<Money profile=\{profile\} draft=\{draft\} actor=\{actor\} salesCaseId=\{sales\?\.handoff\.caseId\} nextUi=\{nextUi\}/u);
  assert.match(profile, /<History profile=\{profile\} nextUi=\{nextUi\} \/>/u);
});

test("файлы нового вида: каждый до 150 строк, без серверных действий, источников чтения и тёмной темы; единственные чтения — прежние", () => {
  // 13.11.2026: «График платежей» и отдельная карточка чеков студента вошли в одну «Оплату» — двух файлов больше нет.
  assert.ok(NEW_FILES.length >= 15, `файлов: ${NEW_FILES.length}`);
  const reads = new Set();
  for (const file of NEW_FILES) {
    const source = read(file);
    assert.ok(source.split("\n").length <= 150, `${file}: ${source.split("\n").length} строк`);
    assert.doesNotMatch(source, /"use server"/u, file);
    assert.doesNotMatch(source, /\bdark:/u, file);
    // Только значения: `import type` стирается при сборке и ничего не читает.
    for (const path of [...source.matchAll(/^import (?!type )[^;]*?from "([^"]+)"/gmu)].map((match) => match[1])) {
      assert.doesNotMatch(path, /supabase|\/server\/|repository|platform-guards/u, `${file}: ${path}`);
      if (/-source$|-actions$|LeadInterestFact$/u.test(path)) reads.add(`${file.split("/").pop()}:${path}`);
    }
  }
  // «Договор и оплата» читает сводку 189 тем же читателем, что `CaseAgreementBlock`; «Анкета» — «Интересует» тем же, что «Сведения» лида.
  // Плюс одно чтение 349: чеки из разбора документов, ждущие оплату, — той же карточки «Оплаты и чеки» (одиночный читатель, своя карточка вне next/).
  assert.deepEqual([...reads].sort(), [
    "AnketaOtherFacts.tsx:../../LeadInterestFact",
    "MoneyAgreementNext.tsx:@/lib/v3/case-agreement-source",
    // 29.12.2026: «Удалённые» той же карточки «Оплата» (505).
    "MoneyAgreementNext.tsx:@/lib/v3/case-removals-source",
    "MoneyAgreementNext.tsx:@/lib/v3/pending-receipts-source",
    "MoneyAgreementNext.tsx:@/lib/v3/sales-evo-rate-source", "MoneyAgreementNext.tsx:@/lib/v3/student-receipts-source",
  ]);
  assert.match(read(`${NEW_DIR}/MoneyAgreementNext.tsx`), /await readCaseAgreement\(actor, studentCaseId\)/u);
  assert.match(read("src/components/staff/profile/CaseAgreementBlock.tsx"), /await readCaseAgreement\(actor, studentCaseId\)/u);
  assert.match(read(`${NEW_DIR}/AnketaOtherFacts.tsx`), /await readLeadInterestState\(profile\.leadId\)/u);
});

test("права и условия вкладки «Договор и оплата» одни на оба вида: `moneyPanelPlan` читают `Money` и `MoneyNext`", () => {
  assert.match(read("src/components/staff/profile/tabs.tsx"), /= moneyPanelPlan\(\{\s*draft, actor, salesCaseId, financeVisible, contractWorkspace: Boolean\(contractWorkspace\),/u);
  assert.match(read(`${NEW_DIR}/MoneyNext.tsx`), /= moneyPanelPlan\(\{\s*draft, actor, salesCaseId, financeVisible, contractWorkspace: Boolean\(contractWorkspace\),/u);
  const plan = read("src/components/staff/profile/money-panels.ts");
  for (const rule of [/finance\.event\.confirm/u, /staffPresentationCan\(actor, "admissions\.read"\)/u, /actor\.presentationRole !== "sales"/u, /isStaffPreview\(actor\)/u]) assert.match(plan, rule);
});

test("первая загрузка: «Ещё N» панели — лёгкая заглушка с ленивой настоящей; клиентские куски прежних экранов не тянут `ui/*`, `cn` и Radix", () => {
  const facade = read("src/components/staff/profile/next/MoreSheet.tsx");
  assert.match(facade, /lazy\(\(\) => import\("\.\/MoreSheetImpl"\)/u);
  assert.match(facade, /\.catch\(onLazyFailed\(\{ default: MoreSheetStatic \}\)\)/u);
  assert.match(facade, /className=\{OUTLINE_BUTTON\}/u, "заглушка — те же классы, что у `Button variant=outline w-fit`");
  assert.doesNotMatch(facade, /DetailSheet|ui\/button|@\/lib\/utils/u, "панель и Radix Dialog не импортируются статически");
  // Прежние клиентские файлы (общие с прежним видом) не знают про `ui/*`: классы карточки приходят свойством или строкой.
  for (const file of ["ProfileDocumentsClient", "StudentProfileFields", "StudentProfileExportHistory", "CaseMoney", "ProfileAdmissionsWorkspace"]) {
    const source = read(`src/components/staff/profile/${file}.tsx`);
    assert.doesNotMatch(source, /from "@\/components\/ui\/|from "@\/lib\/utils"|from "radix-ui"/u, `${file}: без ui/*, cn и Radix`);
  }
  assert.match(read("src/components/staff/profile/StudentProfileFields.tsx"), /cardClass\?: string;/u);
  assert.match(read(`${NEW_DIR}/AnketaNext.tsx`), /cardClass=\{CARD_FRAME\}/u);
  // «Документы»: единственный новый импорт клиентского файла — раскладка без `ui/*` и Radix (HelpTip — лёгкая заглушка).
  const layout = read(`${NEW_DIR}/DocumentsNextLayout.tsx`);
  assert.doesNotMatch(layout, /from "@\/components\/ui\/|from "@\/lib\/utils"|DetailSheet|MoreSheet/u);
});

test("`card-classes.ts` — те же классы, что у `Card`, `CardTitle` и `CardContent` (иначе карточки клиентских кусков разошлись бы с набором)", () => {
  const classes = read("src/components/kit/card-classes.ts");
  const card = read("src/components/ui/card.tsx");
  const constant = (name) => classes.match(new RegExp(`export const ${name} = "([^"]+)"`, "u"))?.[1] ?? assert.fail(name);
  assert.ok(card.includes(`"${constant("CARD_FRAME").replace(" data-[size=sm]:gap-2 data-[size=sm]:py-3", "")}`), "CARD_FRAME — начало классов `Card`");
  assert.ok(card.includes(`cn("${constant("CARD_TITLE")}"`), "CARD_TITLE — классы `CardTitle`");
  assert.ok(card.includes(`cn("${constant("CARD_BODY")}`), "CARD_BODY — начало классов `CardContent`");
  assert.equal(constant("CARD_FRAME").includes("data-[size=sm]"), false);
  assert.match(classes, /export const CARD_FRAME_FLAT = CARD_FRAME\.replace\(" py-4", ""\);/u);
  assert.doesNotMatch(classes, /^import /mu, "файл без импортов");
});

test("прежний вид не тронут признаком: классы и разметка прежних вкладок на своих местах, у прежних клиентских файлов признак по умолчанию выключен", () => {
  const client = read("src/components/staff/profile/ProfileDocumentsClient.tsx");
  assert.match(client, /nextUi = false,/u);
  assert.match(client, /<section aria-labelledby="case-documents-title" className="min-w-0 space-y-3" data-testid="v3-case-documents">/u);
  assert.match(read("src/components/staff/profile/CaseMoney.tsx"), /className="@container min-w-0 rounded-card border border-border bg-surface"/u);
  assert.match(read("src/components/staff/profile/CaseMoney.tsx"), /nextUi = false,/u);
  assert.match(read("src/components/staff/profile/ProfileAdmissionsWorkspace.tsx"), /bare = false,/u);
  assert.match(read("src/components/staff/profile/ProfileAdmissionsWorkspace.tsx"), /className=\{bare \? "divide-y divide-border" : "mt-3 divide-y divide-border border-y border-border"\}/u);
  assert.match(read("src/components/staff/profile/PartnerPacketsPanel.tsx"), /: "group scroll-mt-4 border-b border-border"/u);
  assert.match(read("src/components/staff/profile/StudentProfileFields.tsx"), /"space-y-3 rounded-card border border-border bg-surface p-4"/u);
  // Портальный общий файл остаётся на своих классах (роли `t-*` в нём запрещены тестом общих файлов).
  assert.doesNotMatch(read("src/components/staff/profile/StudentProfileExportHistory.tsx"), /\bt-(item|section|body)/u);
});

test("есть стенды и снимки: Chromium-стенд вкладок и клиентские проверки панелей лежат рядом", () => {
  for (const file of ["tests/e2e/card-tabs-next-static-render.cjs", "tests/e2e/card-tabs-next-checks.cjs", "tests/e2e/card-tabs-client.cjs", "tests/e2e/card-tabs-fixtures.cjs", "tests/e2e/card-tabs-page.cjs"]) {
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
});
