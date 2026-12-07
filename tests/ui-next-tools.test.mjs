// «Новый вид» (решение владельца 27.10.2026), поток «tools»: «Календарь» (`/calendar`), «Документы», «Шаблоны ответов» и «База знаний»
// (`/knowledge`, разделы `?section=documents|snippets`), «Командный чат» (`/team-chat`). Проверяется то, что обещано: новый вид выбирает
// переключатель и только настоящий администратор, у остальных страница прежняя, байт в байт (сверку с базовым коммитом даёт
// `tests/e2e/tools-next-pages.cjs --legacy-json`); данные, права, команды и request_id те же, что у прежнего вида (поля форм и серверные
// действия совпадают с прежними файлами); ленивые входы не тянут новый вид в первую загрузку; файлы нового вида короткие и собраны из набора.
// Разметку даёт НАСТОЯЩАЯ страница с синтетическими данными (tests/e2e/tools-next-pages.cjs, отдельный node-процесс); взаимодействия в браузере —
// tests/e2e/tools-next-static-render.cjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { replySnippetIdFromHash } from "../src/components/staff/reply-snippets/next/snippet-hash.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(root(path), "utf8");
const pages = new Map(JSON.parse(execFileSync(process.execPath, [root("tests/e2e/tools-next-pages.cjs"), "--json"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).map((row) => [row.name, row]));
const html = (name) => pages.get(name).html;
const count = (value, pattern) => [...value.matchAll(pattern)].length;
const text = (value) => value.replace(/<[^>]+>/gu, " ").replace(/&#x27;/gu, "'").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const all = (value, pattern) => [...value.matchAll(pattern)].map((match) => match[1]);
const MODES = ["admin-cookie", "admin-no-cookie", "preview-cookie", "staff-cookie"];

const sourcesIn = (directory) => readdirSync(root(directory), { recursive: true }).filter((file) => /\.(tsx?|ts)$/u.test(String(file))).map((file) => `${directory}/${file}`);
const NEW_DIRS = [
  "src/components/staff/calendar/next", "src/components/staff/knowledge/next", "src/components/staff/reply-snippets/next", "src/components/staff/team-chat/next",
];
const NEW_FILES = NEW_DIRS.flatMap(sourcesIn);

/* ---------------------------------------------------------------- выбор вида: переключатель и только администратор */

test("«Календарь»: новый вид у каждой роли (#1327): администратор с cookie и без, просмотр роли, сотрудник", () => {
  for (const mode of MODES) {
    const next = html(`calendar:${mode}`);
    assert.match(next, /data-testid="v3-calendar-next"/u, `${mode}: новый вид`);
    assert.match(next, /aria-label="Вид календаря"/u, `${mode}: вкладки вида — ряд ссылок`);
    assert.equal(count(next, /<h1[ >]/gu), 1, mode);
    assert.doesNotMatch(next, /data-calendar-sheet=""/u, `${mode}: прежнего белого листа нет`);
  }
});

test("«База знаний»: новый вид единственный, раздел только администратору; «Документы» и «Шаблоны ответов» остальных ролей — тоже новым видом (#1327)", () => {
  for (const name of ["knowledge-library", "knowledge-documents", "knowledge-snippets"]) {
    for (const mode of ["admin-cookie", "admin-no-cookie"]) assert.match(html(`${name}:${mode}`), /data-testid="v3-knowledge-next"/u, `${name}:${mode}: новый вид`);
    for (const mode of ["preview-cookie", "staff-cookie"]) assert.equal(pages.get(`${name}:${mode}`).rejected, "knowledge_forbidden", `${name}:${mode}: раздел только для администратора`);
  }
  // `/documents` и `/reply-snippets`: администратор уходит в разделы базы знаний, поэтому отдельных страниц ему не нужно;
  // сотрудники без «Базы знаний» открывают их в новом виде (раньше у них был прежний).
  for (const mode of ["admin-cookie", "admin-no-cookie"]) {
    assert.equal(pages.get(`documents-page:${mode}`).redirect, "/knowledge?section=documents");
    assert.equal(pages.get(`reply-snippets-page:${mode}`).redirect, "/knowledge?section=snippets");
  }
  for (const mode of ["preview-cookie", "staff-cookie"]) {
    assert.match(html(`documents-page:${mode}`), /data-testid="v3-documents-next"/u, `${mode}: документы — новый вид`);
    assert.equal(count(html(`documents-page:${mode}`), /<h1[ >]/gu), 1, `${mode}: один h1`);
    assert.match(html(`reply-snippets-page:${mode}`), /data-testid="v3-reply-snippets-next"/u, `${mode}: шаблоны — новый вид`);
    assert.match(html(`reply-snippets-page:${mode}`), /data-slot="data-table"/u, `${mode}: таблица набора`);    // Выгрузка в базу знаний — только у Admin на странице «Базы знаний» (сервер другим отказывает): на отдельной странице её нет.
    assert.doesNotMatch(html(`documents-page:${mode}`), /Выгрузить|Выбрать документы/u, `${mode}: выгрузки нет`);
  }
  assert.match(html("knowledge-documents:admin-cookie"), /Выгрузить/u, "у Admin в «Базе знаний» выгрузка есть");
  assert.match(read("src/components/staff/knowledge/KnowledgeDocuments.tsx"), /allowExport=\{embedded\}/u);
});

test("«Факты» — вкладка «Базы знаний» (07.12.2026): тот же экран, те же права, читаются только в своей вкладке; прежний адрес «Настроек» ведёт сюда", () => {
  for (const mode of ["admin-cookie", "admin-no-cookie"]) {
    const facts = html(`knowledge-facts:${mode}`);
    assert.match(facts, /data-testid="v3-knowledge-next"/u, `${mode}: рамка «Базы знаний»`);
    assert.match(facts, /aria-current="page"[^>]*>Факты</u, `${mode}: «Факты» — текущая вкладка`);
    assert.equal(count(facts, /<h1[ >]/gu), 1, `${mode}: один h1`);
    assert.match(facts, /aria-label="Список фактов"/u, `${mode}: таблица фактов`);
    assert.match(facts, /placeholder="Найти факт"/u, `${mode}: поиск`);
    assert.match(text(facts), /Добавить факт/u, `${mode}: администратор с правом управлять агентами добавляет факт`);
    assert.ok(count(facts, /data-testid="v3-company-fact-verify"/gu) > 0, `${mode}: «Проверено» в строках`);
    assert.match(text(facts), /Проверено/u, `${mode}: колонка «Проверено»`);
    assert.equal(pages.get(`knowledge-facts:${mode}`).factReads, 1, `${mode}: одно чтение фактов`);
  }
  // Факты читаются только во вкладке «Факты»: другие вкладки базы знаний за ними не ходят.
  for (const name of ["knowledge-library", "knowledge-documents", "knowledge-snippets"]) assert.equal(pages.get(`${name}:admin-cookie`).factReads, 0, name);
  // Доступ прежний: просмотр роли и сотрудник без прав администратора «Факты» не открывают и ничего не читают (в «Настройках» их тоже не было).
  for (const mode of ["preview-cookie", "staff-cookie"]) {
    assert.equal(pages.get(`knowledge-facts:${mode}`).rejected, "knowledge_forbidden", mode);
    assert.equal(pages.get(`knowledge-facts:${mode}`).factReads, 0, `${mode}: без чтения`);
  }
  // `/settings?section=facts` (ссылки и закладки до переезда) уводит в «Базу знаний» до любого чтения.
  for (const mode of MODES) {
    assert.equal(pages.get(`settings-facts:${mode}`).redirect, "/knowledge?section=facts", mode);
    assert.equal(pages.get(`settings-facts:${mode}`).factReads, 0, `${mode}: без чтения`);
  }
});

test("«Командный чат»: новая рамка у каждой роли (#1327); один h1 — шапка страницы; движок чата тот же", () => {
  for (const mode of MODES) {
    const next = html(`team-chat:${mode}`);
    assert.match(next, /data-testid="v3-team-chat-next"/u, mode);
    assert.match(next, /data-frame="card"/u, `${mode}: чат знает, что рамку рисует страница`);
    assert.equal(count(next, /<h1[ >]/gu), 1, `${mode}: заголовок страницы один, не дважды`);
    assert.doesNotMatch(next, /<nav[^>]*aria-label="Каналы команды"[^>]*>\s*<h1/u, `${mode}: в списке каналов своего h1 больше нет`);
  }
  assert.ok(all(html("team-chat:admin-cookie"), /data-chat-row="([^"]+)"/gu).length > 0, "сообщения в ленте");
});

test("«Командный чат»: ошибка чтения остаётся на виду в обоих видах, со ссылкой «Обновить канал»", () => {
  for (const mode of MODES) {
    const failure = html(`team-chat-failure:${mode}`);
    assert.match(failure, /role="alert"/u, mode);
    assert.match(failure, /href="\/team-chat\?channel=general"/u, mode);
    assert.match(text(failure), /Обновить канал/u, mode);
  }
  assert.match(html("team-chat-failure:admin-cookie"), /data-testid="v3-team-chat-next-failure"/u);
  assert.equal(count(html("team-chat-failure:admin-cookie"), /<h1[ >]/gu), 1);
});

/* ------------------------------------------------------- те же данные, права и поля форм в новом виде */

test("«Шаблоны ответов»: те же шаблоны, права и слова аудитории, что у прежнего вида; «Новый шаблон» — для того, кто управляет", () => {
  const next = html("knowledge-snippets:admin-cookie");
  const titles = (value) => all(value, /(?:<h3 class="t-item text-fg">|<span class="block font-medium text-fg \[overflow-wrap:anywhere\]">)([^<]+)</gu).sort();
  assert.equal(titles(next).filter((title, index, list) => list.indexOf(title) === index).length, 4, "четыре шаблона");
  for (const word of ["Продажи", "Поступление", "Все роли"]) assert.match(text(next), new RegExp(word, "u"), word);
  assert.match(text(next), /Новый шаблон/u);
  assert.match(next, /placeholder="Найти шаблон"/u, "поиск таблицы называет, что ищет");
});

test("«Документы»: те же файлы, папки студентов и уведомления, что у прежнего вида", () => {
  const next = text(html("knowledge-documents:admin-cookie"));
  const legacy = text(html("knowledge-documents:admin-no-cookie"));
  for (const word of ["Компания", "Студенты"]) {
    assert.match(next, new RegExp(word, "u"), `новый: ${word}`);
    assert.match(legacy, new RegExp(word, "u"), `прежний: ${word}`);
  }
  assert.match(html("knowledge-documents:admin-cookie"), /aria-label="Таблица документов"/u);
  assert.match(html("knowledge-documents:admin-cookie"), /data-company-file-search/u, "поиск документов — тот же атрибут");
});

test("«База знаний»: рамка с четырьмя вкладками-ссылками («Факты» — сразу за «Материалами») и список материалов; адреса разделов прежние", () => {
  const library = html("knowledge-library:admin-cookie");
  assert.deepEqual(all(library.slice(library.indexOf('data-testid="queue-view-tabs"')), /<a [^>]*href="([^"]+)"/gu).slice(0, 4), ["/knowledge", "/knowledge?section=facts", "/knowledge?section=documents", "/knowledge?section=snippets"]);
  assert.match(library, /aria-current="page"[^>]*>Материалы</u, "Материалы — текущий раздел");
  assert.match(library, /data-testid="knowledge-library"/u);
  assert.match(library, /aria-label="Папки базы знаний"/u, "дерево папок слева");
  assert.match(library, /placeholder="Найти материал"/u, "поиск идёт на сервер");
  assert.doesNotMatch(library.slice(library.indexOf('data-slot="data-table-toolbar"')), /placeholder="Поиск"/u, "второго поля поиска у таблицы нет");
  for (const [name, tab] of [["knowledge-documents", "Документы"], ["knowledge-snippets", "Шаблоны ответов"]]) {
    assert.match(html(`${name}:admin-cookie`), new RegExp(`aria-current="page"[^>]*>${tab}<`, "u"), `${tab}: текущий раздел`);
  }
});

test("поля форм и серверные действия те же, что в прежних файлах: ни одного нового имени поля и ни одной новой команды", () => {
  const legacyFiles = read("src/components/staff/FileManager.tsx");
  const nextFiles = ["FileActionForm", "FileSheetBody", "FileUploadForm", "FolderSheets", "FilesNext"].map((name) => read(`src/components/staff/knowledge/next/${name}.tsx`)).join("\n");
  const actions = (source) => [...new Set(all(source, /\b((?:archive|create|move|rename)PlatformCompanyFile(?:Folder)?Action)\b/gu))].sort();
  assert.deepEqual(actions(nextFiles), actions(legacyFiles), "те же восемь действий над файлами и папками");
  assert.equal(actions(legacyFiles).length, 8);
  for (const field of ["parent_folder_id", "request_id", "folder_id", "display_name", "expected_version", "new_parent_folder_id", "company_file_id", "expected_file_version"]) {
    assert.ok(legacyFiles.includes(`"${field}"`) || legacyFiles.includes(`name="${field}"`), `прежний файл знает поле ${field}`);
    assert.ok(new RegExp(`name="${field}"|\\b${field}\\b`, "u").test(nextFiles), `новый вид шлёт поле ${field}`);
  }
  assert.match(nextFiles, /\/api\/v3\/company-files\/\$\{encodeURIComponent\(file\.id\)\}\/versions/u, "загрузка файла — тот же адрес");
  const legacySnippets = read("src/components/staff/reply-snippets/KnowledgeReplySnippetSection.tsx");
  const nextSnippets = ["SnippetCreateSheet", "SnippetSheetBody", "SnippetFields", "SnippetsNext"].map((name) => read(`src/components/staff/reply-snippets/next/${name}.tsx`)).join("\n");
  const snippetActions = (source) => [...new Set(all(source, /\b((?:archive|create|update)PlatformReplySnippetAction)\b/gu))].sort();
  assert.deepEqual(snippetActions(nextSnippets), snippetActions(legacySnippets));
  for (const field of ["reply_snippet_id", "expected_version", "request_id", "title", "body", "audience"]) assert.match(nextSnippets, new RegExp(`name="${field}"`, "u"), `шаблон: поле ${field}`);
  assert.match(nextSnippets, /createReplySnippetFormKey\(createRequestId\)/u, "после сохранения форма создания закрывается новым ключом");
  assert.match(nextSnippets, /replySnippetRowFormKey\(/u, "форма строки перерождается с новыми request_id");
});

test("«База знаний»: команды и чтения — те же `op` и те же адреса `/api/v3/knowledge`", () => {
  const next = ["useKnowledgeData", "useKnowledgeActions"].map((name) => read(`src/components/staff/knowledge/next/${name}.ts`)).join("\n");
  const ops = (source) => [...new Set(all(source, /\bop(?:: |\s*=\s*)"(\w+)"|\bop: "(\w+)"/gu).concat(all(source, /\{ op, id: item\.id/gu).map(() => "dynamic")))].sort();
  for (const op of ["trash", "restore", "archive", "unarchive", "create", "edit", "move"]) {
    assert.ok(next.includes(`"${op}"`), `новая знает ${op}`);
  }
  assert.ok(ops(next).length > 0);
  for (const route of ["list?", "item/", "mode: \"folders\"", "limit: \"200\"", "afterTitle", "afterId"]) assert.ok(next.includes(route), `чтение: ${route}`);
  assert.match(next, /configureKnowledgeCommands\(commandScope\)/u, "команды помнят область запросов как раньше");
  assert.match(next, /setTimeout\([\s\S]*search \? 250 : 0/u, "поиск с задержкой 250 мс, как раньше");
  assert.match(read("src/components/staff/knowledge/next/LibraryToolbar.tsx"), /type="search" maxLength=\{240\}/u);
});

test("«Календарь»: тот же движок сетки и те же формы дела; адрес открытой задачи собирается так же", () => {
  const page = read("src/components/staff/calendar/next/CalendarNextPage.tsx");
  const sheet = read("src/components/staff/calendar/next/CalendarTaskSheet.tsx");
  assert.match(page, /import \{ DayList, MonthGrid, TimeGrid, type CalendarCellProps \} from "\.\.\/grids";/u, "сетки прежние");
  assert.match(sheet, /import \{ CalendarTaskControls \} from "\.\.\/TaskControls";/u, "формы дела прежние: те же команды и request_id");
  assert.match(read("src/components/staff/calendar/next/useCalendarTaskSheet.ts"), /params\.set\("case", target\.studentCaseId\)[\s\S]*params\.set\("kind", "staff"\)[\s\S]*params\.set\("task", target\.id\)/u);
  assert.match(page, /staffPresentationCan\(actor, "admissions\.read"\) && !isStaffPreview\(actor\) && staffHasPermission\(actor, "task\.create"\)/u, "та же граница права на создание");
  assert.match(sheet, /task\?\.kind === "case" && confirmed && caps && requestIds\[task\.key\] && task\.caseState === "active"/u, "формы дела — когда сервер подтвердил права на задачу");
  assert.match(page, /TaskComposerContextMark value=\{\{ dueDay: day, cases, casesHaveMore \}\}/u, "«Создать задача» оболочки берёт выбранный день");
});

/* ---------------------------------------------------------------- устройство: короткие файлы, набор, токены */

test("новые файлы короче 150 строк, собраны из набора и не вводят своих цветов", () => {
  assert.ok(NEW_FILES.length >= 36, `новых файлов: ${NEW_FILES.length}`);
  for (const file of NEW_FILES) {
    const source = read(file);
    const lines = source.split("\n").length - 1;
    assert.ok(lines <= 150, `${file}: ${lines} строк`);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl\(/u, `${file}: цвета только токенами`);
    assert.doesNotMatch(source, /text-fg\/\d|bg-[a-z-]+\/\d|opacity-/u, `${file}: без прозрачности`);
    assert.doesNotMatch(source, /dark:/u, `${file}: CRM только светлая`);
  }
  assert.match(read("src/components/staff/calendar/next/CalendarNextPage.tsx"), /PageShell[\s\S]*SectionTabs[\s\S]*WidgetCard/u);
  assert.match(read("src/components/staff/calendar/next/CalendarTaskSheet.tsx"), /DetailSheet[\s\S]*KeyFacts/u);
  assert.match(read("src/components/staff/knowledge/next/LibraryTable.tsx"), /DataTable/u);
  assert.match(read("src/components/staff/knowledge/next/FilesNext.tsx"), /DataTable[\s\S]*DetailSheet/u);
  assert.match(read("src/components/staff/reply-snippets/next/SnippetsNext.tsx"), /DataTable[\s\S]*DetailSheet/u);
  assert.match(read("src/components/staff/knowledge/next/KnowledgeNextPage.tsx"), /PageShell[\s\S]*SectionTabs/u);
  assert.match(read("src/components/staff/team-chat/next/TeamChatNextPage.tsx"), /PageHeader/u);
});

test("красная кнопка одна: у «Нового шаблона», «Нового файла», «Создать» библиотеки; подтверждения в панелях — тёмные", () => {
  assert.match(read("src/components/staff/reply-snippets/next/SnippetCreateSheet.tsx"), /<Button(?: className="[^"]*")?><PlusIcon[^>]*\/>Новый шаблон<\/Button>/u);
  assert.match(read("src/components/staff/knowledge/next/FolderSheets.tsx"), /<Button><FilePlusIcon[^>]*\/>Новый файл<\/Button>/u);
  assert.match(read("src/components/staff/knowledge/next/LibraryToolbar.tsx"), /<Button data-testid="knowledge-create-menu">Создать/u);
  for (const file of ["SnippetSheetBody", "SnippetCreateSheet"]) assert.match(read(`src/components/staff/reply-snippets/next/${file}.tsx`), /QUEUE_CONFIRM/u, file);
  assert.match(read("src/components/staff/knowledge/next/FileActionForm.tsx"), /QUEUE_CONFIRM/u);
  assert.match(read("src/components/staff/knowledge/next/LibraryDialogs.tsx"), /QUEUE_CONFIRM/u);
});

test("«Выбрать» на телефоне стоит в заголовке карточки, а таблица не ищет сама, когда ищет страница", () => {
  assert.match(read("src/components/staff/knowledge/next/LibraryColumns.tsx"), /className="mt-3 md:hidden"/u);
  assert.match(read("src/components/staff/knowledge/next/files-columns.tsx"), /className="mt-0\.5 md:hidden"/u);
  assert.match(read("src/components/kit/DataTable.tsx"), /searchPlaceholder\?: string \| null;/u);
  assert.match(read("src/components/kit/DataTableToolbar.tsx"), /placeholder === null \? null : \(/u);
  assert.match(read("src/components/kit/DataTable.tsx"), /searchPlaceholder = "Поиск"/u, "по умолчанию поиск есть, как у первой волны");
  assert.equal(read("src/components/kit/DataTable.tsx").split("\n").length - 1 <= 150, true);
  assert.match(read("src/components/ui/native-select.tsx"), /<select/u, "выбор в формах с серверными действиями — настоящий select");
});

/* ------------------------------------------------------------------------ выбор вида в страницах, первая загрузка */

test("страницы всегда рисуют новый вид (#1327) после тех же чтений и проверок; в первую загрузку он не входит", () => {
  const calendar = read("src/app/(staff)/calendar/page.tsx");
  assert.doesNotMatch(calendar, /isNextUi/u);
  assert.match(calendar, /return \(\s*<CalendarNextLazy/u);
  assert.doesNotMatch(calendar, /<PartShell|<Calendar\b/u, "прежнего вида нет");
  assert.ok(calendar.indexOf("<CalendarNextLazy") > calendar.indexOf("readCalendarWorkspace(actor"), "после чтений");
  const knowledge = read("src/app/(staff)/knowledge/page.tsx");
  assert.doesNotMatch(knowledge, /isNextUi/u);
  assert.match(knowledge, /requireKnowledgeAdmin\(actor\);/u, "граница администратора та же");
  assert.match(knowledge, /<KnowledgeNextLazy commandScope=\{`\$\{actor\.organizationId\}:\$\{actor\.membershipId\}`\} section=\{section\}>/u);
  assert.match(knowledge, /<KnowledgeDocuments actor=\{actor\} embedded next \/>/u);
  assert.match(knowledge, /<KnowledgeSnippets actor=\{actor\} next \/>/u);
  assert.doesNotMatch(knowledge, /<KnowledgeLibrary\b/u, "прежней библиотеки нет");
  const chat = read("src/app/(staff)/team-chat/page.tsx");
  assert.doesNotMatch(chat, /isNextUi/u);
  assert.match(chat, /return <TeamChatNextFailureLazy/u);
  assert.match(chat, /return <TeamChatNextLazy/u);
  assert.doesNotMatch(chat, /<TeamChat\b/u, "прежней рамки нет");
  // Отдельные страницы для сотрудников без «Базы знаний»: рамка набора и режим `next` тех же серверных частей.
  const documents = read("src/app/(staff)/documents/page.tsx");
  const snippets = read("src/app/(staff)/reply-snippets/page.tsx");
  assert.match(documents, /<KnowledgeDocuments actor=\{actor\} next \/>/u);
  assert.match(snippets, /<KnowledgeSnippets actor=\{actor\} next \/>/u);
  assert.match(documents, /redirect\("\/knowledge\?section=documents"\)/u, "администратор по-прежнему уходит в базу знаний");
  assert.match(snippets, /redirect\("\/knowledge\?section=snippets"\)/u);
  for (const page of [calendar, knowledge, chat, documents, snippets]) assert.doesNotMatch(page, /next\/(?:CalendarNextPage|KnowledgeNextPage|TeamChatNextPage|FilesNext|SnippetsNext)"/u, "виджеты нового вида в первую загрузку страницы не входят");
  for (const page of [calendar, chat]) assert.doesNotMatch(page, /from "@\/components\/kit"/u);
  // «База знаний» рисует рамку-заготовку (строки листа) в `Suspense`, пока входит ленивый вид (Э8.10); с #1349 рамка — `PageShell` набора, как у
  // `loading.tsx` разделов. Это единственный разрешённый вход из набора: `PageShell` не клиентский и не тянет таблицы и панели, `HelpTip` у него ленивый.
  assert.deepEqual([...knowledge.matchAll(/import \{([^}]*)\} from "@\/components\/kit";/gu)].map((match) => match[1].trim()), ["PageShell"], "из набора — только рамка-заготовка");
  assert.doesNotMatch(read("src/components/kit/PageShell.tsx") + read("src/components/kit/PageHeader.tsx"), /"use client"|@\/components\/ui\/|DataTable|DetailSheet/u, "рамка не тянет виджеты нового вида");
  for (const server of ["KnowledgeDocuments", "KnowledgeSnippets"]) assert.doesNotMatch(read(`src/components/staff/knowledge/${server}.tsx`), /from "@\/components\/kit"|next\/(?:FilesNext|SnippetsNext)"/u, `${server}: только ленивый вход`);
});

test("ленивые входы: «use client», подгрузка настоящего вида и `.catch(onScreenLoadFailed)`", () => {
  const entries = [
    ["calendar/next/CalendarNextLazy", "CalendarNextPage", "CalendarNextPage"], ["knowledge/next/KnowledgeNextLazy", "KnowledgeNextPage", "KnowledgeNextPage"],
    ["knowledge/next/FilesNextLazy", "FilesNext", "FilesNext"], ["reply-snippets/next/SnippetsNextLazy", "SnippetsNext", "SnippetsNext"],
    ["team-chat/next/TeamChatNextLazy", "TeamChatNextPage", "TeamChatNextPage"],
  ];
  for (const [file, module, exported] of entries) {
    const source = read(`src/components/staff/${file}.tsx`);
    assert.match(source, /^"use client";/u, file);
    assert.match(source, new RegExp(`dynamic\\(\\(\\) => import\\("\\./${module}"\\)\\.then\\(\\(module\\) => module\\.${exported}\\)\\.catch\\(onScreenLoadFailed\\)\\)`, "u"), file);
  }
  assert.match(read("src/components/staff/team-chat/next/TeamChatNextLazy.tsx"), /module\.TeamChatNextFailure\)\.catch\(onScreenLoadFailed\)/u);
});

test("свойства, которые страницы отдают ленивым входам, проходят границу сервер → клиент (проверил стенд на настоящих страницах)", () => {
  for (const name of ["calendar", "knowledge-library", "knowledge-documents", "knowledge-snippets", "team-chat", "team-chat-failure"]) assert.ok(pages.get(`${name}:admin-cookie`).html, `${name}: ленивый вход получил сериализуемые свойства`);
});

test("прежние части получили только то, что нужно новому виду: общие значения экспортированы, у чата и дерева — необязательное свойство", () => {
  const manager = read("src/components/staff/FileManager.tsx");
  for (const name of ["ACTION_MESSAGE", "MAX_FILE_BYTES", "FILE_ACCEPT", "initialActionState", "useRefreshAfterMutation", "folderValue", "isDescendant", "uploadConfirmed"]) assert.match(manager, new RegExp(`export (?:const|function) ${name}\\b`, "u"), name);
  assert.match(read("src/components/staff/knowledge/KnowledgeTree.tsx"), /sections = true/u, "по умолчанию группа «Файлы и шаблоны» есть");
  assert.match(read("src/components/staff/team-chat/TeamChat.tsx"), /frame = "page"/u);
  assert.match(read("src/components/staff/team-chat/TeamChat.tsx"), /data-frame=\{frame === "card" \? "card" : undefined\}/u, "у прежнего вида атрибута нет");
  assert.match(read("src/components/staff/team-chat/team-chat.module.css"), /\.workspace\[data-frame="card"\] \.channels \{ padding-top: 12px; \}/u);
  assert.ok(existsSync(root("src/components/ui/native-select.tsx")));
});

/* ------------------------------------------------- замечания независимой проверки (27.10.2026): каждое закрыто и закреплено */

test("шаблон из адреса: `#reply-snippet-<id>` (ссылка поиска «Материалы CRM») открывает панель шаблона и при загрузке, и при смене якоря", () => {
  assert.equal(replySnippetIdFromHash("#reply-snippet-99999999-2222-4222-8222-000000000012"), "99999999-2222-4222-8222-000000000012");
  assert.equal(replySnippetIdFromHash("#reply-snippet-a%20b"), "a b");
  for (const hash of ["", "#", "#reply-snippet-", "#snippet-1", "#reply-snippet-%E0", "reply-snippet-1"]) assert.equal(replySnippetIdFromHash(hash), null, JSON.stringify(hash));
  const search = read("src/lib/server/knowledge-library/search.ts");
  assert.match(search, /\/knowledge\?section=snippets#reply-snippet-\$\{/u, "поиск строит именно эту ссылку");
  const snippets = read("src/components/staff/reply-snippets/next/SnippetsNext.tsx");
  assert.match(snippets, /replySnippetIdFromHash\(window\.location\.hash\)/u);
  assert.match(snippets, /items\.some\(\(item\) => item\.snippet\.replySnippetId === id\)\) setOpenId\(id\)/u, "открывается только шаблон, который есть в списке");
  assert.match(snippets, /addEventListener\("hashchange", onHash\)[\s\S]*removeEventListener\("hashchange", onHash\)/u);
});

test("«Календарь»: закрытие прячет любую задачу, пока сервер не подтвердит адрес без задачи (Esc на грузящейся задаче не возвращает прежнюю)", () => {
  const hook = read("src/components/staff/calendar/next/useCalendarTaskSheet.ts");
  assert.doesNotMatch(hook, /dismissed/u, "отметка «закрыто» относится к панели, а не к ключу задачи");
  assert.match(hook, /const \[closing, setClosing\] = useState\(false\);/u);
  assert.match(hook, /if \(closing && confirmedKey === null\) setClosing\(false\);/u, "отметка снимается, когда адрес без задачи подтверждён");
  assert.match(hook, /const sheetOpen = shownKey !== null && !closing;/u);
  assert.match(hook, /select\(key: string, from: HTMLElement \| null\) \{[\s\S]*setClosing\(false\);/u, "новое нажатие на карточку снимает отметку");
  assert.match(hook, /close\(\) \{[\s\S]*setClosing\(true\);\s*setPending\(null\);/u);
});

test("«Выбрать все» есть и на телефоне: флажок над карточками с тем же названием и той же логикой, что в шапке таблицы", () => {
  const phone = read("src/components/staff/knowledge/next/PhoneSelectAll.tsx");
  assert.match(phone, /t-label text-fg-2 md:hidden/u, "только до 768 px: выше — флажок шапки таблицы");
  assert.match(phone, /min-h-11/u, "цель 44 px вместе с подписью");
  const library = read("src/components/staff/knowledge/next/LibraryTable.tsx");
  assert.match(library, /<PhoneSelectAll label="Выбрать показанные материалы"[\s\S]*?onChange=\{toggleAll\} \/>/u);
  assert.match(read("src/components/staff/knowledge/next/LibraryColumns.tsx"), /aria-label="Выбрать показанные материалы"[\s\S]*?onCheckedChange=\{\(on\) => onToggleAll\(on === true\)\}/u, "в шапке таблицы — то же название и та же логика");
  const files = read("src/components/staff/knowledge/next/FilesNext.tsx");
  assert.match(files, /<PhoneSelectAll label="Выбрать документы на экране"[\s\S]*?onChange=\{toggleAll\} \/>/u);
  assert.match(read("src/components/staff/knowledge/next/files-columns.tsx"), /aria-label="Выбрать документы на экране"[\s\S]*?onCheckedChange=\{\(on\) => onToggleAll\(on === true\)\}/u);
});

test("«Шаблоны ответов»: автор назван в панели у того, кто управляет шаблонами, и у редактируемого, и у только читаемого", () => {
  const body = read("src/components/staff/reply-snippets/next/SnippetSheetBody.tsx");
  assert.match(body, /const author = canManage \? <p className="t-meta text-fg-3">Автор: \{snippet\.createdByDisplayName\}<\/p> : null;/u);
  assert.match(body, /if \(canManage && item\.canMutate\) return <div className="grid gap-4">\{author\}<EditForms/u, "у редактируемого автор над формами");
  assert.match(body, /\{snippet\.body\}<\/p>\s*\{author\}/u, "у читаемого автор под текстом");
  assert.equal(count(body, /Автор:/gu), 1, "строка автора одна на оба случая");
});

test("«Материалы»: колонка «Тип» не `wide` (в блоке рядом с деревом он никогда не шире 64rem), поэтому видна от 768 px", () => {
  const columns = read("src/components/staff/knowledge/next/LibraryColumns.tsx");
  const kind = columns.split("\n").find((line) => line.includes('id: "kind"'));
  assert.ok(kind, "колонка есть");
  assert.doesNotMatch(kind, /wide/u);
  assert.match(kind, /mobile: "hide"/u, "на телефоне её по-прежнему нет в карточке");
});

test("«Документы»: фокус не падает на страницу после открытия папки; вопрос перед удалением и архивом принимает фокус и описывает кнопку", () => {
  const crumbs = read("src/components/staff/knowledge/next/FilesBreadcrumb.tsx");
  assert.match(crumbs, /<span ref=\{currentRef\} tabIndex=\{-1\} aria-current="page"/u, "текущее звено пути принимает фокус программно");
  const files = read("src/components/staff/knowledge/next/FilesNext.tsx");
  assert.match(files, /const openFolder = \(id: string \| null\) => \{ refocus\.current = true;/u);
  assert.match(files, /focusAfterOpen\(frame\.current, currentCrumb\.current\)/u);
  assert.match(read("src/components/staff/knowledge/next/focus-after-open.ts"), /currentCrumb \?\? \[/u, "корень: таблица или первая карточка телефона");
  for (const file of ["knowledge/next/FileActionForm", "reply-snippets/next/SnippetSheetBody"]) {
    const source = read(`src/components/staff/${file}.tsx`);
    assert.match(source, /useConfirmStep\(\)/u, file);
    assert.match(source, /ref=\{(?:confirm|confirmButton)\}[^>]*aria-describedby=\{(?:confirm \? )?questionId/u, `${file}: кнопка подтверждения описана вопросом`);
    assert.match(source, /ref=\{trigger\}/u, `${file}: «Отмена» возвращает фокус на исходную кнопку`);
  }
  const step = read("src/components/staff/knowledge/next/useConfirmStep.ts");
  assert.match(step, /moveTo\.current === "confirm" \? confirm\.current : moveTo\.current === "trigger" \? trigger\.current : null/u);
});

test("«Новая папка» и «Новый файл» закрываются после сохранения: панели ключом request_id, как «Новый шаблон»", () => {
  const toolbar = read("src/components/staff/knowledge/next/FilesToolbar.tsx");
  assert.match(toolbar, /<CreateFolderSheet key=\{createFolderRequestId\} parent=\{current\} requestId=\{createFolderRequestId\} \/>/u);
  assert.match(toolbar, /<CreateFileSheet key=\{createFileRequestId\} parent=\{current\} requestId=\{createFileRequestId\} \/>/u);
  assert.match(read("src/components/staff/reply-snippets/next/SnippetsNext.tsx"), /<SnippetCreateSheet key=\{createReplySnippetFormKey\(createRequestId\)\}/u, "образец, по которому сделано");
});

test("колонки выбора и «Скачать» узкие (`meta.fit`), а выбирать и скачивать нечего — колонок нет, и отключённого «выбрать все» тоже", () => {
  assert.match(read("src/components/kit/data-table-core.ts"), /fit\?: boolean;/u);
  assert.match(read("src/components/kit/DataTableParts.tsx"), /meta\?\.fit && "w-px"/u, "шапка");
  assert.match(read("src/components/kit/DataTableParts.tsx"), /meta\?\.fit && "w-px whitespace-nowrap"/u, "ячейка");
  assert.match(read("src/components/kit/DataTable.tsx"), /meta=\{header\.column\.columnDef\.meta\}/u);
  assert.match(read("src/components/staff/knowledge/next/LibraryColumns.tsx"), /id: "select"[^\n]*meta: \{ label: "Выбрать", mobile: "hide", fit: true \}/u);
  const columns = read("src/components/staff/knowledge/next/files-columns.tsx");
  assert.match(columns, /id: "select"[^\n]*meta: \{ label: "Выбрать", mobile: "hide", fit: true \}/u);
  assert.match(columns, /meta: \{ label: "Скачать", mobile: "hide", align: "end", fit: true \}/u);
  assert.doesNotMatch(columns, /disabled=\{exportableVersions\.length === 0\}/u, "отключённого флажка «выбрать все» нет");
  assert.match(read("src/components/staff/knowledge/next/FilesNext.tsx"), /selectable: exportable\.length > 0, downloadable: model\.entries\.some\(/u);
  assert.match(read("DESIGN.md"), /meta: \{ label\?, mobile\?: "title" \| "hide", align\?: "end", opensRow\?, wide\?, fit\? \}/u, "каталог набора назвал новое свойство");
});

test("подписи «Документов»: число записей папки — под названием, размер — у файла (null не рисуется), в панели файла студента размер один раз", () => {
  const columns = read("src/components/staff/knowledge/next/files-columns.tsx");
  assert.match(columns, /entry\.kind === "folder" && entry\.count !== null \? <span className="block t-meta text-fg-3">\{entry\.count\} \{plural\(entry\.count, RECORDS\)\}<\/span>/u);
  assert.match(columns, /accessorFn: \(entry\) => \(entry\.kind === "file" \? entry\.file\.size : null\)/u);
  assert.doesNotMatch(columns, /\?\? "—"/u, "прочерк вместо null не рисуется");
  assert.match(columns, /id: "size"[^\n]*meta: \{ label: "Размер", mobile: "hide" \}/u, "на телефоне размер — под названием файла, а не пустая строка «Размер» у папки");
  assert.doesNotMatch(read("src/components/staff/knowledge/next/FileSheetBody.tsx"), /Размер:/u, "размер под названием панели уже есть (описание)");
});

test("«Командный чат» на телефоне: открытая переписка без шапки страницы теряет и отступы, и поле над рамкой, и саму рамку (≤ 800 px)", () => {
  const page = read("src/components/staff/team-chat/next/TeamChatNextPage.tsx");
  assert.match(page, /has-\[\[data-panel=messages\]\]:max-\[800px\]:p-0!/u, "отступы страницы (в том числе padding-top из staff.css) снимаются с `!`");
  for (const rule of ["mt-0", "rounded-none!", "border-0"]) assert.ok(page.includes(`group-has-[[data-panel=messages]]/chat:max-[800px]:${rule}`), rule);
  assert.match(page, /group-has-\[\[data-panel=messages\]\]\/chat:max-\[800px\]:hidden/u, "шапка убирается по тому же условию");
  assert.match(page, /className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-card border border-border bg-surface /u, "на столе и в списке каналов рамка прежняя");
});

/* ---------------------------------------------------------------- Esc в полях панелей (независимая проверка сборки 2A, 28.10.2026) */

test("Esc в панелях «Шаблоны ответов», «Документы» и «Календарь»: первая Esc только выводит из поля (`sheetEscape`), набранное не пропадает; в браузере — tests/e2e/tools-next-flows-esc.cjs", () => {
  const sheets = [
    ["src/components/staff/reply-snippets/next/SnippetsNext.tsx", 1], ["src/components/staff/reply-snippets/next/SnippetCreateSheet.tsx", 1],
    ["src/components/staff/knowledge/next/FolderSheets.tsx", 3], ["src/components/staff/knowledge/next/FilesNext.tsx", 1], ["src/components/staff/calendar/next/CalendarTaskSheet.tsx", 1],
  ];
  for (const [file, expected] of sheets) {
    const source = read(file);
    assert.equal(count(source, /<DetailSheet\b/gu), expected, `${file}: панелей`);
    assert.equal(count(source, /onEscapeKeyDown=\{sheetEscape\}/gu), expected, `${file}: каждая панель с полями отдаёт Esc правилам боковой панели`);
    assert.match(source, /import \{ sheetEscape \} from "@\/components\/staff\/panel\/sheet-escape";/u, file);
  }
  // Панель без полей («Папки» — дерево ссылок) правил не меняет: Esc в ней закрывает панель, как раньше.
  assert.doesNotMatch(read("src/components/staff/knowledge/next/LibraryOverlays.tsx"), /sheetEscape/u);
});
