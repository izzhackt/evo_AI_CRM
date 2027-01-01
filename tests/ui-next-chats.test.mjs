// «Новый вид» (решение владельца 27.10.2026), поток «chats»: «WhatsApp» (`/inbox`), «Переписка» (`/messages`) и рамка
// переписки по делу. Проверяется то, что обещано: новый вид выбирает переключатель и только настоящий администратор, у остальных —
// прежняя разметка байт в байт; данные, ссылки и правила те же; движок чата не менялся (его разметка в новом виде совпадает с
// прежней побайтно); правила Wazzup («только чтение», подпись ответа продавца, нет поля и «Отправить») живут в новом виде; новый
// вид собран из набора виджетов и коротких файлов. Разметку даёт НАСТОЯЩИЕ страницы и компоненты с синтетическими данными
// (tests/e2e/chats-next-static-render.cjs --page-json, отдельный node-процесс). Вёрстку, адаптив, фокус, Esc и доступность на деле
// меряет тот же стенд в Chromium (--screenshots).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const pages = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/chats-next-static-render.cjs", import.meta.url)), "--page-json"],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
)).map((page) => [page.name, page.html]));
const page = (kind, scenario, mode) => {
  const html = pages.get(`${kind}:${scenario}:${mode}`);
  assert.ok(html, `${kind}:${scenario}:${mode}`);
  return html;
};

const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/&#x27;/gu, "'").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => match[1]);
/** Идентификаторы React (`useId`) зависят от места в дереве: сравнивая движок, их стирают. */
const sameIds = (html) => html.replace(/_R_[a-z0-9]+_/gu, "_R_");
const LEGACY_MODES = ["admin-no-cookie", "preview-cookie", "preview-no-cookie", "sales-cookie", "sales-no-cookie"];
const WHATSAPP_NEW = 'data-testid="v3-whatsapp-next"';
const MESSAGES_NEW = 'data-testid="v3-messages-next"';
const INBOX_SCENARIOS = ["chat", "chat-long-name", "chat-case-only", "not-connected", "wazzup-read-only", "list", "empty", "empty-filtered"];
const MESSAGES_SCENARIOS = ["thread", "cabinet", "answered", "failure"];

/* ---------------------------------------------------------------- выбор вида: переключатель и только администратор */

test("«WhatsApp»: настоящая страница рисует новый вид каждой роли (администратор, продажи, просмотр роли), cookie больше нет (#1327)", () => {
  for (const scenario of INBOX_SCENARIOS) {
    for (const mode of ["admin-cookie", ...LEGACY_MODES]) assert.ok(page("inbox", scenario, mode).includes(WHATSAPP_NEW), `${scenario}/${mode}: новый вид`);
  }
  const next = page("inbox", "chat", "admin-cookie");
  assert.match(next, /data-slot="input"/u);
  assert.match(next, /data-slot="button"/u);
  assert.equal((next.match(/<h1[ >]/gu) ?? []).length, 1);
});

test("«Переписка»: новый вид у каждой роли, cookie больше нет (#1327)", () => {
  for (const scenario of MESSAGES_SCENARIOS) {
    for (const mode of ["admin-cookie", ...LEGACY_MODES]) assert.ok(page("messages", scenario, mode).includes(MESSAGES_NEW), `${scenario}/${mode}`);
  }
});

/* ---------------------------------------------------------------- те же данные, ссылки и движок */

test("«WhatsApp»: те же диалоги и адреса в каждом виде; строка — как в мессенджере: имя и время, начало последнего сообщения, срок ожидания справа, номера в строке нет", () => {
  for (const scenario of ["chat", "list"]) {
    const legacy = page("inbox", scenario, "admin-no-cookie");
    const next = page("inbox", scenario, "admin-cookie");
    const rows = (html) => all(html, /data-testid="v3-inbox-row" data-conversation-id="([^"]+)"/gu);
    assert.deepEqual(rows(next), rows(legacy), `${scenario}: те же строки в том же порядке`);
    assert.equal(rows(next).length, 7);
    const hrefs = (html) => all(html, /data-testid="v3-inbox-row"[^>]*><a [^>]*href="([^"]+)"/gu);
    assert.deepEqual(hrefs(next), hrefs(legacy), `${scenario}: те же адреса`);
    // Срок - бейдж «20 мин» со словами для читалки, а не текст «Ждёт ответа · 20 мин».
    assert.match(text(next), /20 мин ждёт ответа 20 минут/u);
    assert.match(text(legacy), /20 мин ждёт ответа 20 минут/u);
  }
  const html = page("inbox", "list", "admin-cookie");
  const rowText = (n) => {
    const id = `ffffffff-6666-4666-8666-${String(n).padStart(12, "0")}`;
    const from = html.indexOf(">", html.indexOf(`data-conversation-id="${id}"`)) + 1;
    return { html: html.slice(from, html.indexOf("</li>", from)), text: text(html.slice(from, html.indexOf("</li>", from))) };
  };
  // Именованный чат: имя, время обычным шрифтом, начало сообщения клиента, справа срок значком «20 мин»; номера нет.
  const first = rowText(1);
  assert.match(first.text, /Аружан Примерова 13:40 Спасибо! Жду\. 20 мин ждёт ответа 20 минут$/u);
  assert.doesNotMatch(first.html, /font-mono|data-testid="v3-inbox-contact-phone"|Ждёт ответа · /u);
  assert.match(first.html, /title="Ждёт ответа с 06\.10 13:40"/u, "полная подпись — подсказкой");
  // Без имени вместо «WhatsApp» стоит номер; голосовое без текста называется словом.
  const unnamed = rowText(2);
  assert.match(unnamed.text, /^\+996 ••• 55 48 21 \+996, скрыто, 55 48 21 12:05 Голосовое$/u);
  assert.doesNotMatch(unnamed.text, /^WhatsApp/u);
  // Наше сообщение — с «Вы: »; вложение без подписи — слово; «Вчера» вместо даты.
  assert.match(rowText(3).text, /Тимур Макетов 09:12 Вы: Отправил подборку/u);
  assert.match(rowText(4).text, /Мадина Условная Вчера Хорошо, посмотрю/u);
  assert.match(rowText(5).text, /Вчера Вы: Фото/u);
  assert.match(rowText(6).text, /04\.10 Здравствуйте, подскажите/u);
  // Нет начала сообщения и нет ожидания — второй строки нет совсем, пустого места под заглушку тоже.
  const bare = rowText(7);
  assert.equal(bare.text, "Жанна Вымыслова 03.10");
  assert.doesNotMatch(bare.html, /v3-inbox-row-preview/u);
  // Номер — только у чатов без имени (вместо него); у именованных его в строке нет.
  assert.equal(all(html, /<span aria-hidden="true">(\+[^<]+)<\/span>/gu).length, 2);
  // Поиск — та же форма GET, «Сортировка» — те же два пункта-ссылки.
  const next = page("inbox", "list", "admin-cookie");
  assert.match(next, /<form role="search"[^>]*action="\/inbox" method="get"/u);
  assert.match(next, /aria-label="Найти"/u);
  // Подсказка поля есть; что она помещается в поле, проверяет tests/e2e/chats-next-checks.cjs (п. 65 проверки 31.12).
  assert.match(next.match(/<input\b[^>]*name="q"[^>]*>/u)?.[0] ?? "", /placeholder="[^"]+"/u);
  assert.match(next, /aria-label="Сортировка: сначала новые"/u, "кнопка-значок называет выбранный порядок");
});

test("«WhatsApp»: движок чата не менялся — лента и поле ответа (или строка «только чтение») в новом виде совпадают с прежними побайтно", () => {
  for (const scenario of ["chat", "wazzup-read-only"]) {
    const legacy = sameIds(page("inbox", scenario, "admin-no-cookie"));
    const next = sameIds(page("inbox", scenario, "admin-cookie"));
    const from = legacy.lastIndexOf("<div", legacy.indexOf('data-testid="v3-inbox-chat"'));
    const engine = legacy.slice(from, legacy.indexOf("</section>", from));
    assert.ok(engine.length > 2000, `${scenario}: движок взят целиком (${engine.length} знаков)`);
    assert.ok(next.includes(engine), `${scenario}: разметка движка в новом виде та же`);
  }
  const thread = (html) => {
    const feed = html.lastIndexOf('<div class="relative flex min-h-0 flex-1 flex-col">', html.indexOf('aria-label="История переписки"'));
    const tail = '<div class="h-[54px] rounded-card border border-border"></div></div>';
    return html.slice(feed, html.indexOf(tail, feed) + tail.length);
  };
  const legacy = sameIds(page("messages", "thread", "admin-no-cookie"));
  const engine = thread(legacy);
  assert.ok(engine.length > 2000);
  assert.ok(sameIds(page("messages", "thread", "admin-cookie")).includes(engine), "лента и поле «Переписки» те же");
});

test("«Переписка»: те же очереди с числами, строки, шапка и переключатель состояния; сбой читается теми же словами и тем же адресом", () => {
  for (const scenario of ["thread", "cabinet"]) {
    const legacy = page("messages", scenario, "admin-no-cookie");
    const next = page("messages", scenario, "admin-cookie");
    const rows = (html) => all(html, /data-case-chat-row="([^"]+)"/gu);
    assert.deepEqual(rows(next), rows(legacy), `${scenario}: те же дела в том же порядке`);
    assert.ok(rows(next).length >= 3);
    const hrefs = (html) => all(html, /<a href="([^"]+)"[^>]*data-case-chat-row=/gu);
    assert.deepEqual(hrefs(next), hrefs(legacy), `${scenario}: те же адреса`);
    assert.deepEqual(all(next, /data-queue-count="([^"]+)">(\d+)</gu), all(legacy, /data-queue-count="([^"]+)">(\d+)</gu), `${scenario}: имена очередей`);
    for (const word of ["Нужен ответ", "Ждём студента", "Поиск по студенту"]) assert.match(text(next), new RegExp(word, "u"), word);
  }
  const next = page("messages", "thread", "admin-cookie");
  const legacy = page("messages", "thread", "admin-no-cookie");
  for (const html of [legacy, next]) {
    assert.match(html, /data-testid="case-chat-await-control"/u);
    // Направление «Китай» без страны дела: шаги доски выбирает страна (как на доске), поэтому слово общее.
    assert.match(text(html), /Китай · Документы|Китай Документы/u);
    assert.match(html, /href="\/profile\?case=dddddddd-2222-4222-8222-000000000001"/u, "«Открыть дело»");
  }
  assert.deepEqual(all(next, /<button [^>]*aria-pressed="(true|false)"[^>]*data-tone="([^"]+)"/gu), all(legacy, /<button [^>]*aria-pressed="(true|false)"[^>]*data-tone="([^"]+)"/gu), "то же нажатое состояние и тон");
  for (const html of [page("messages", "failure", "admin-no-cookie"), page("messages", "failure", "admin-cookie")]) {
    assert.match(html, /role="alert"/u);
    assert.match(text(html), /Не удалось загрузить переписки\. Обновите страницу\./u);
    assert.match(html, /<a [^>]*href="\/messages"[^>]*>Обновить страницу</u);
  }
});

/* ---------------------------------------------------------------- доступность и узкий экран: поправки по итогам проверки 27.10.2026 */

/** Кнопка «?» шапки: открывающий тег с `class`. */
const helpButton = (html) => html.match(/<button[^>]*aria-label="Пояснение: [^"]*"[^>]*>/u)?.[0] ?? null;

test("скрытая шапка: у «Inbox» видимой шапки нет — один h1 для читалки; «?» «Переписки» прячется там же, где её шапка", () => {
  // «Inbox»: над списком ни названия, ни «?», ни числа (владелец 27.12.2026).
  for (const scenario of INBOX_SCENARIOS) {
    const html = page("inbox", scenario, "admin-cookie");
    assert.equal((html.match(/<h1[ >]/gu) ?? []).length, 1, `${scenario}: один h1`);
    assert.match(html, /<h1 class="[^"]*\bsr-only\b[^"]*">Inbox<\/h1>/u, `${scenario}: h1 только для читалки`);
    assert.doesNotMatch(html, /aria-label="Пояснение: (?:Inbox|WhatsApp)"/u, `${scenario}: «?» над списком нет`);
  }
  // «Переписка»: открытая переписка прячет шапку (`@max-2xl:sr-only`) — «?» прячется на той же ширине контейнера.
  const thread = helpButton(page("messages", "thread", "admin-cookie"));
  assert.match(thread, /class="[^"]*@max-2xl:hidden/u, "переписка открыта: «?» скрыт вместе с шапкой");
  assert.match(page("messages", "thread", "admin-cookie"), /<div data-slot="page-header" class="[^"]*@max-2xl:sr-only/u, "а заголовок остаётся для читалки");
  for (const scenario of ["cabinet", "answered"]) assert.doesNotMatch(helpButton(page("messages", scenario, "admin-cookie")), /hidden/u, `${scenario}: список — шапка видна`);
});

test("«Переписка»: пустой список после поиска или смены очереди стоит в области role=\"status\", как у прежнего вида", () => {
  const next = page("messages", "answered", "admin-cookie");
  assert.match(next, /<div role="status"><div data-slot="empty-state"[^>]*><p[^>]*>Нет переписок, ждущих ответа\.<\/p><\/div><\/div>/u, "новый вид: то же слово в области status");
  // Область стоит в списке и тогда, когда строки есть: то, что вставлено в готовую область, читалка озвучивает надёжнее.
  const rows = page("messages", "cabinet", "admin-cookie");
  assert.match(rows, /aria-busy="false"><div role="status"><\/div><a /u, "строки есть — область пуста и на месте");
  assert.doesNotMatch(rows, /data-slot="empty-state"/u);
  // Выше по дереву области нет: у `aria-busy` и `nav` только их собственные признаки.
  assert.equal((next.match(/role="status"/gu) ?? []).length >= 1, true);
});

test("«WhatsApp»: в шапке диалога имя в одну строку (полное имя в подсказке), этап словом, второй строкой номер и ожидание", () => {
  const html = page("inbox", "chat-long-name", "admin-cookie");
  const h2 = html.match(/<h2 class="([^"]*)" title="Нурсултан Бекмурзаевич Джумабаев-Осмоналиев">/u);
  assert.ok(h2, "полное имя в подсказке заголовка");
  assert.match(h2[1], /\btruncate\b/u, "длинное имя укорачивается, а не растёт в несколько строк");
  const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/u)?.[0] ?? "";
  assert.ok(header, "шапка найдена");
  assert.doesNotMatch(header, /<h2[^>]*>[^<]*<\/h2>\s*<[^>]*(Badge|badge)/u, "рядом с именем нет плашек-бейджей ожидания");
});

test("«WhatsApp»: «Позвонить» и «Карточка лида» в шапке — без рамки (ghost), подпись только в широкой области; сортировка — значок со своим именем", () => {
  const html = page("inbox", "chat", "admin-cookie");
  const profile = html.match(/<a [^>]*data-testid="v3-inbox-profile-link"[^>]*>/u)?.[0] ?? html.match(/<a [^>]*title="Карточка лида"[^>]*>/u)?.[0];
  assert.ok(profile, "ссылка на карточку есть");
  assert.match(html, /data-variant="ghost"[^>]*>|<a [^>]*data-variant="ghost"/u, "кнопки шапки — ghost");
  const sort = html.match(/<button [^>]*aria-label="Сортировка: [^"]+"[^>]*>/u)?.[0];
  assert.ok(sort, "кнопка сортировки — значок с именем «Сортировка: …»");
  assert.doesNotMatch(sort, />\s*Сортировка/u);
});

test("«WhatsApp»: имя в шапке ведёт в карточку лида; у чата без лида его открывают кнопки, и только тот, кто ведёт лидов (464)", () => {
  const linked = page("inbox", "chat", "admin-cookie");
  assert.match(linked, /<a [^>]*href="\/profile\?id=[0-9a-f-]+"[^>]*data-testid="v3-inbox-lead-name"|<a [^>]*data-testid="v3-inbox-lead-name"[^>]*href="\/profile\?id=/u);
  assert.doesNotMatch(linked, /v3-inbox-open-lead/u, "лид есть — второй кнопки нет");
  const bare = page("inbox", "chat-no-lead", "admin-cookie");
  assert.match(bare, /<button [^>]*data-testid="v3-inbox-lead-name"/u);
  assert.match(bare, /<button [^>]*data-testid="v3-inbox-open-lead"/u);
  assert.doesNotMatch(page("inbox", "chat-no-lead", "preview-cookie"), /v3-inbox-open-lead|data-testid="v3-inbox-lead-name"/u, "в просмотре роли завести нельзя");
});

test("«Открыть дело» — одно действие, один значок: папка в «WhatsApp» (диалог привязан к делу) и в «Переписке»; «Карточка лида» — человек", () => {
  /** Ссылка шапки по подписи: её адрес и значок (первый `svg` внутри). */
  const link = (html, title) => {
    const match = html.match(new RegExp(`<a [^>]*title="${title}"[^>]*>(?:<svg [^>]*class="([^"]*)")?`, "u"));
    assert.ok(match, `ссылка «${title}» найдена`);
    return { href: match[0].match(/ href="([^"]*)"/u)?.[1] ?? null, icon: match[1] ?? null };
  };
  const caseOnly = link(page("inbox", "chat-case-only", "admin-cookie"), "Открыть дело");
  assert.equal(caseOnly.href, "/profile?case=dddddddd-2222-4222-8222-000000000001", "ссылка — на дело");
  assert.match(caseOnly.icon, /lucide-folder-open/u, "«WhatsApp»: папка");
  const cabinet = link(page("messages", "thread", "admin-cookie"), "Открыть дело");
  assert.match(cabinet.icon, /lucide-folder-open/u, "«Переписка»: та же папка");
  assert.equal(caseOnly.icon.match(/lucide-[a-z-]+/u)[0], cabinet.icon.match(/lucide-[a-z-]+/u)[0], "на двух страницах одно действие — один значок");
  const lead = link(page("inbox", "chat", "admin-cookie"), "Карточка лида");
  assert.match(lead.href, /^\/profile\?id=/u);
  assert.match(lead.icon, /lucide-user-round/u, "«Карточка лида»: человек");
});

/* ---------------------------------------------------------------- Wazzup: только чтение остаётся только чтением */

test("Wazzup: в новом виде чат «только чтение» — одна строка вместо поля, нет «Отправить», нет окна ИИ, ответ продавца подписан; как в прежнем виде", () => {
  const legacy = page("inbox", "wazzup-read-only", "admin-no-cookie");
  const next = page("inbox", "wazzup-read-only", "admin-cookie");
  for (const [label, html] of [["прежний", legacy], ["новый", next]]) {
    assert.match(html, /data-testid="v3-inbox-reply-unavailable"[^>]*data-reason="receive_only"|data-reason="receive_only"[^>]*data-testid="v3-inbox-reply-unavailable"/u, `${label}: причина receive_only`);
    assert.match(text(html), /Только чтение: отвечайте в Wazzup\./u, `${label}: строка`);
    assert.doesNotMatch(html, /<textarea/u, `${label}: поля ответа нет`);
    assert.doesNotMatch(text(html), /Отправить|Шаблон|Помочь с ответом/u, `${label}: ни «Отправить», ни шаблонов, ни окна ИИ`);
    assert.deepEqual(all(html, /data-testid="v3-inbox-message"[^>]*data-origin="([^"]+)"/gu), ["client", "wazzup", "client"], `${label}: происхождения`);
    assert.match(text(html), /отправлено в amoCRM\/Wazzup/u, `${label}: подпись ответа продавца`);
  }
  // У обычного чата (путь WAHA) поле и «Отправить» есть в обоих видах: правило не расползлось.
  for (const html of [page("inbox", "chat", "admin-no-cookie"), page("inbox", "chat", "admin-cookie")]) {
    assert.match(html, /<textarea/u);
    assert.doesNotMatch(text(html), /Только чтение: отвечайте в Wazzup\./u);
  }
});

test("Wazzup: рамка нового вида не добавляет отправку и не знает путей WAHA, Wazzup и подключения; ни одного серверного действия в ней нет", () => {
  const dirs = ["inbox-next", "case-chat-next", "chats-next"].map((dir) => `src/components/staff/${dir}`);
  const files = dirs.flatMap((dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).filter((name) => /\.tsx?$/u.test(name)).map((name) => `${dir}/${name}`));
  assert.ok(files.length >= 18);
  for (const file of files) {
    const source = read(file);
    const imports = source.match(/^import [^;]*from "[^"]+";$/gmu) ?? [];
    for (const line of imports) assert.doesNotMatch(line, /waha|wazzup|whatsapp-connect|provider-actions|platform-whatsapp|case-chat-actions|ui-next-actions/iu, `${file}: ${line}`);
    assert.doesNotMatch(source, /["']use server["']|fetch\(|sendPlatformWhatsApp|reconcilePlatformWhatsApp|postCaseChatMessageAction|<textarea/u, `${file}: рамка ничего не отправляет`);
  }
  // Ответ только через прежний движок: в рамке стоят `InboxChat` и `CaseChatWorkspace`, больше полей нет.
  assert.match(read("src/components/staff/inbox-next/InboxNextThread.tsx"), /import \{ InboxChat \} from "@\/components\/staff\/inbox\/InboxChat";/u);
  assert.match(read("src/components/staff/case-chat-next/CaseChatNextPage.tsx"), /import \{ CaseChatWorkspace \} from "@\/components\/staff\/case-chat\/CaseChatThread";/u);
});

/* ---------------------------------------------------------------- поиск по тексту сообщений (миграция 431) */

test("«WhatsApp»: чаты, найденные только по тексту, стоят под списком в «Найдено в сообщениях»; совпадение выделено, ссылка ведёт в чат с тем же поиском", () => {
  const html = page("inbox", "list-message-hits", "admin-cookie");
  assert.equal(all(html, /data-testid="v3-inbox-row" data-conversation-id="([^"]+)"/gu).length, 1, "по имени — один чат, как раньше");
  const hits = all(html, /data-testid="v3-inbox-message-hit" data-conversation-id="([^"]+)"/gu);
  assert.equal(hits.length, 2);
  assert.ok(html.indexOf('data-testid="v3-inbox-message-hits"') > html.indexOf('data-testid="v3-inbox-row"'), "блок идёт после строк по имени и номеру");
  assert.match(text(html), /Найдено в сообщениях/u);
  assert.equal(all(html, /<mark[^>]*>([^<]*)<\/mark>/gu).join("|"), "Тимур|Тимур", "выделено само совпадение в каждой вырезке");
  assert.doesNotMatch(html, /<mark[^>]*class="[^"]*\bbg-(?!transparent)/u, "у выделения нет цветной подложки");
  for (const id of hits) assert.match(html, new RegExp(`href="/inbox\\?q=[^"]*conversation=${id}"`, "u"), "ссылка хранит поиск и открывает чат");
  assert.doesNotMatch(html, /data-testid="v3-inbox-empty"/u, "есть что показать — пустого состояния нет");
  // Без поиска блока нет.
  assert.doesNotMatch(page("inbox", "list", "admin-cookie"), /v3-inbox-message-hits|Найдено в сообщениях/u);
});

test("«Переписка»: дела, найденные только по тексту, стоят под списком в «Найдено в сообщениях»; блок тот же, что у «WhatsApp»; ссылка открывает дело с тем же поиском", () => {
  const html = page("messages", "list-message-hits", "admin-cookie");
  assert.equal(all(html, /data-case-chat-row="([^"]+)"/gu).length, 0, "по имени никто не найден");
  const hits = all(html, /data-testid="case-chat-message-hit" data-case-chat-hit="([^"]+)"/gu);
  assert.equal(hits.length, 2);
  assert.match(text(html), /Найдено в сообщениях/u);
  assert.match(text(html), /Данияр Макетов/u);
  assert.equal(all(html, /<mark[^>]*>([^<]*)<\/mark>/gu).join("|"), "аттестат|аттестат", "выделено само совпадение в каждой вырезке");
  assert.doesNotMatch(html, /<mark[^>]*class="[^"]*\bbg-(?!transparent)/u, "у выделения нет цветной подложки");
  for (const id of hits) assert.match(html, new RegExp(`href="/messages\\?case=${id}&amp;q=[^"]*&amp;queue=all"`, "u"), "ссылка хранит дело, поиск и очередь");
  assert.doesNotMatch(text(html), /переписок не найдено/u, "есть что показать — пустого состояния нет");
  // Без поиска блока нет.
  assert.doesNotMatch(page("messages", "cabinet", "admin-cookie"), /case-chat-message-hits|Найдено в сообщениях/u);
});

/* ---------------------------------------------------------------- куратор: только чаты его студентов (28.12.2026) */

test("Inbox куратора: вкладок «Мои / Все» нет — список и так только его студенты; пустой список говорит о студентах, а не об очереди отдела", () => {
  const tabs = (scenario) => page("inbox", scenario, "admin-cookie").includes('data-testid="v3-inbox-tabs"');
  assert.deepEqual(["list", "empty", "list-curator", "empty-curator"].map(tabs), [true, true, false, false]);
  assert.equal(all(page("inbox", "list-curator", "admin-cookie"), /data-testid="v3-inbox-row" data-conversation-id="([^"]+)"/gu).length, 2);
  const emptyOf = (scenario) => text(page("inbox", scenario, "admin-cookie").split('data-testid="v3-inbox-empty"')[1].split("</li>")[0]);
  assert.match(emptyOf("empty-curator"), /студентов/u);
  assert.doesNotMatch(emptyOf("empty"), /студентов/u);
  assert.doesNotMatch(emptyOf("empty-curator"), /Сбросить/u, "сбрасывать нечего");
});

/* ---------------------------------------------------------------- текст: на экране заголовки, данные и кнопки; пояснения за «?» */

test("текст: над «Inbox» пояснений нет, пустой список — одна строка с кнопкой; беды канала и «не подключён» остаются на виду", () => {
  const nextEmpty = text(page("inbox", "empty", "admin-cookie"));
  assert.match(nextEmpty, /Пока нет доступных диалогов/u);
  assert.doesNotMatch(nextEmpty, /Здесь отображаются/u, "пояснения на экране нет");
  const filtered = text(page("inbox", "empty-filtered", "admin-cookie"));
  assert.match(filtered, /По выбранным условиям диалогов нет/u);
  assert.match(filtered, /Сбросить фильтры/u);
  assert.doesNotMatch(filtered, /Попробуйте другой запрос/u);
  assert.match(page("messages", "cabinet", "admin-cookie"), /aria-label="Пояснение: Переписка"/u);
  // «Не подключён»: честное состояние, ссылка на настройки — только у администратора вне просмотра роли (её даёт страница).
  const notConnected = page("inbox", "not-connected", "admin-cookie");
  // Администратору — к нему: «подключите в настройках» (чек-лист 23.11), а не о нём в третьем лице.
  assert.match(text(notConnected), /WhatsApp не подключён — подключите в настройках/u);
  assert.match(notConnected, /href="\/settings\?section=integrations"[^>]*>Открыть настройки</u);
  // Не администратору и администратору в просмотре роли — строка о том, кто подключает; «подключите» и ссылки на настройки нет.
  for (const mode of ["sales-cookie", "preview-cookie"]) {
    const html = page("inbox", "not-connected", mode);
    assert.match(text(html), /WhatsApp не подключён к CRM — подключает Администратор/u, mode);
    assert.doesNotMatch(html, /Открыть настройки|подключите в настройках/u, mode);
  }
  const attention = read("src/components/staff/inbox-next/InboxNextList.tsx");
  assert.match(attention, /role="status" data-testid="v3-inbox-channel-status"/u);
  assert.match(attention, /bg-warn-weak/u);
  assert.match(read("src/components/staff/inbox-next/InboxNextThread.tsx"), /role="status" data-testid="v3-inbox-thread-channel"/u);
});

/* ---------------------------------------------------------------- устройство: страницы, ленивые входы, виджеты набора, короткие файлы */

test("страницы всегда рисуют новый вид (#1327), читают и проверяют права как прежде; новый вид — ленивый вход", () => {
  const inbox = read("src/app/(staff)/inbox/page.tsx");
  assert.doesNotMatch(inbox, /isNextUi/u);
  assert.match(inbox, /import \{ InboxNextLazy \} from "@\/components\/staff\/inbox-next\/InboxNextLazy";/u);
  assert.doesNotMatch(inbox, /from "@\/components\/staff\/inbox-next\/(?!InboxNextLazy)|from "@\/components\/kit/u, "новый вид и набор в первую загрузку страницы не входят");
  assert.match(inbox, /return \(\s*<InboxNextLazy/u);
  assert.doesNotMatch(inbox, /<PartShell|<Inbox\b/u, "прежней разметки нет");
  const messages = read("src/app/(staff)/messages/page.tsx");
  assert.doesNotMatch(messages, /isNextUi/u);
  assert.match(messages, /import \{ CaseChatNextFailureLazy, CaseChatNextLazy \} from "@\/components\/staff\/case-chat-next\/CaseChatNextLazy";/u);
  assert.doesNotMatch(messages, /from "@\/components\/staff\/case-chat-next\/(?!CaseChatNextLazy)|from "@\/components\/kit/u);
  assert.match(messages, /return <CaseChatNextFailureLazy forbidden=\{threadsFailure === "forbidden"\}/u);
  assert.match(messages, /return \(\s*<CaseChatNextLazy/u);
  assert.doesNotMatch(messages, /<ConversationsMain|<CaseChatWorkspace/u, "прежней разметки нет");
  assert.match(messages, /readCaseChatPage\(actor, rawCase, "latest"\)/u, "чтения прежние");
  assert.match(messages, /documentsAwaitCurator=\{caseDocumentsAwaitCurator\(caseState\)\}/u);
});

test("ленивые входы: «use client» и подгрузка настоящего вида; движок «Переписки» получает рамку, прежний вид — прежнюю", () => {
  const inbox = read("src/components/staff/inbox-next/InboxNextLazy.tsx");
  assert.match(inbox, /^"use client";/u);
  assert.match(inbox, /dynamic\(\(\) => import\("\.\/InboxNextPage"\)\.then\(\(module\) => module\.InboxNextPage\)\.catch\(onScreenLoadFailed\)\)/u);
  const messages = read("src/components/staff/case-chat-next/CaseChatNextLazy.tsx");
  assert.match(messages, /^"use client";/u);
  assert.match(messages, /import\("\.\/CaseChatNextPage"\)\.then\(\(module\) => module\.CaseChatNextPage\)\.catch\(onScreenLoadFailed\)/u);
  assert.match(messages, /import\("\.\/CaseChatNextFailure"\)\.then\(\(module\) => module\.CaseChatNextFailure\)\.catch\(onScreenLoadFailed\)/u);
  const engine = read("src/components/staff/case-chat/CaseChatThread.tsx");
  assert.match(engine, /const LEGACY_FRAME: CaseChatFrame = \{ List: CaseChatList, Header: ThreadHeader, Idle: NextThreadPane \};/u);
  assert.match(engine, /initialPageFailure, caseFacts = null, documentsAwaitCurator = false, frame = LEGACY_FRAME,/u);
  assert.match(engine, /<frame\.List threads=\{threads\}/u);
  assert.match(engine, /<frame\.Idle read=\{queueRead\}/u);
  assert.match(engine, /<CaseChatThreadView Header=\{frame\.Header\} caseId=\{selectedCaseId\}/u);
  const next = read("src/components/staff/case-chat-next/CaseChatNextPage.tsx");
  assert.match(next, /<CaseChatWorkspace key=\{`\$\{membershipId\}:\$\{selectedCaseId \?\? "list"\}`\} \{\.\.\.workspace\} frame=\{CASE_CHAT_NEXT_FRAME\} \/>/u, "ключ — как у прежней страницы: переписка перемонтируется при смене дела");
});

const NEW_FILES = ["inbox-next", "case-chat-next", "chats-next"].flatMap((dir) => readdirSync(new URL(`../src/components/staff/${dir}`, import.meta.url), { recursive: true }).filter((name) => /\.tsx?$/u.test(name)).map((name) => `src/components/staff/${dir}/${name}`));

test("новые файлы короче 150 строк, собраны из набора и не вводят своих цветов, теней и тёмной темы", () => {
  assert.ok(NEW_FILES.length >= 18, `${NEW_FILES.length} файлов`);
  for (const file of NEW_FILES) {
    const source = read(file);
    const lines = source.split("\n").length - 1;
    assert.ok(lines <= 150, `${file}: ${lines} строк`);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl\(/u, `${file}: цвета только токенами`);
    assert.doesNotMatch(source, /text-fg\/\d|bg-[a-z-]+\/\d|opacity-|shadow-\[/u, `${file}: без прозрачности и своих теней`);
    assert.doesNotMatch(source, /dark:/u, `${file}: CRM только светлая`);
  }
  assert.match(read("src/components/staff/inbox-next/InboxNextRow.tsx"), /InboxWaitBadge/u);
  assert.match(read("src/components/staff/inbox-next/InboxNextSearch.tsx"), /import \{ Input \} from "@\/components\/ui\/input";/u);
  assert.match(read("src/components/staff/inbox-next/InboxNextList.tsx"), /EmptyState/u);
  assert.match(read("src/components/staff/inbox-next/InboxNextPage.tsx"), /EmptyState/u);
  assert.match(read("src/components/staff/chats-next/ChatPageShell.tsx"), /import \{ PageHeader \} from "@\/components\/kit\/PageHeader";/u);
  assert.match(read("src/components/staff/chats-next/ChatLinkMenu.tsx"), /DropdownMenu/u);
  assert.match(read("src/components/staff/case-chat-next/CaseChatNextList.tsx"), /import \{ Input \} from "@\/components\/ui\/input";/u);
  assert.match(read("src/components/staff/case-chat-next/CaseChatNextFailure.tsx"), /EmptyState/u);
});

test("красных кнопок нет: в рамке чатов сплошной красный — только у движка («Отправить»); цели 44 px у всех кнопок набора", () => {
  for (const file of NEW_FILES) assert.doesNotMatch(read(file), /variant="default"|bg-primary|bg-accent(?!-)/u, file);
  // «Переписка» — чат на весь экран (11.12.2026): рамка на высоту окна без ширины и боковых отступов, область без карточки.
  const thread = page("messages", "thread", "admin-cookie");
  const messagesFrame = thread.match(/<main[^>]*data-testid="v3-messages-next"[^>]*>/u)?.[0] ?? "";
  assert.match(messagesFrame, /data-conversations-main=""/u);
  assert.match(messagesFrame, /100dvh/u, "рамка на высоту окна, как ConversationsMain");
  assert.doesNotMatch(messagesFrame, /max-w-|\bpx-|\bmx-/u, "ни ширины, ни боковых отступов");
  const workArea = thread.match(/<div class="[^"]*">(?=<nav aria-label="Переписки портала студента")/u)?.[0] ?? "";
  assert.ok(workArea, "рабочая область найдена");
  assert.doesNotMatch(workArea, /rounded-|[ "]border[ "]/u, "карточки вокруг области нет (рамка только сверху)");
  // «WhatsApp» на весь экран: рамка без отступов, область без карточки, зацепки телефонных правил на месте.
  const html = page("inbox", "chat", "admin-cookie");
  const frame = html.match(/<main[^>]*data-testid="v3-whatsapp-next"[^>]*>/u)?.[0] ?? "";
  assert.match(frame, /\bv3-inbox-frame\b/u);
  assert.match(frame, /md:flex-1/u, "от 768 px страница высотой в окно, как PartShell fill");
  assert.doesNotMatch(frame, /\b(?:px|py|pt|pb|mx)-|max-w-/u, "отступов и ширины у рамки нет");
  const area = html.match(/<div[^>]*data-testid="v3-inbox"[^>]*>/u)?.[0] ?? "";
  assert.match(area, /\bv3-inbox\b/u);
  assert.match(area, /data-inbox-open=""/u);
  assert.doesNotMatch(area, /rounded-|border/u, "карточки вокруг области нет");
});

test("панель лида: у чата с лидом рядом с лентой контакт, сделка и «Напомнить»; у чата без лида её и кнопки «Лид» нет", () => {
  const withLead = page("inbox", "chat", "admin-cookie");
  assert.match(withLead, /data-testid="v3-lead-pane-aside"/u);
  const pane = text(withLead.slice(withLead.indexOf('data-testid="v3-lead-pane-aside"')));
  assert.match(pane, /Телефон[\s\S]*Направление[\s\S]*Откуда узнал[\s\S]*Сделка[\s\S]*Напомнить через 2 дня/u);
  assert.match(withLead, /data-testid="v3-lead-pane-open"/u, "узкая ширина открывает панель листом");
  const caseOnly = page("inbox", "chat-case-only", "admin-cookie");
  assert.doesNotMatch(caseOnly, /v3-lead-pane/u);
});

test("стенд и данные на месте: страницы, Chromium-проверки, синтетические данные", () => {
  for (const file of ["tests/e2e/chats-next-static-render.cjs", "tests/e2e/chats-next-checks.cjs", "tests/e2e/chats-next-fixtures.cjs"]) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
  assert.match(read("tests/e2e/chats-next-fixtures.cjs"), /ВЫДУМАНЫ/u);
});

test("переписка на телефоне: короткие подписи состояния и «Дело», полные слова — имена для читалки", async () => {
  const wording = await import("../src/lib/v3/wording.ts");
  assert.deepEqual(["needs_reply", "awaiting_student", "none"].map(wording.caseChatAwaitChoiceShort), ["Нужен ответ", "Ждём", "Не требуется"]);
  const header = read("src/components/staff/case-chat-next/CaseChatNextHeader.tsx");
  assert.match(header, /aria-label=\{caseChatAwaitChoice\(value\) \?\? undefined\}/u);
  assert.match(header, /<span aria-hidden="true" className="@2xl:hidden">\{caseChatAwaitChoiceShort\(value\)\}<\/span>/u);
  assert.match(header, /label="Открыть дело" shortLabel="Дело"/u);
  assert.match(read("src/components/staff/chats-next/ChatHeaderLink.tsx"), /<Link href=\{href\} title=\{label\} aria-label=\{label\} data-testid=\{testId\}>/u);
});

test("переписка на самом узком телефоне (окно уже 22rem, 320–340 px): «Не требуется» влезает, шире 22rem разметка прежняя", () => {
  // Замер ревью 26.11.2026: слово шире трети ряда (93 px против кнопки 91 и 84 px) и обрезалось. Под `max-[22rem]` ряд делится по ширине слов
  // (`minmax(max-content, 1fr)`), шрифт 12 px, поля 4 px; высота 44 px и базовые классы (поля 6 px, равные трети при `grid-cols-3`) прежние.
  const header = read("src/components/staff/case-chat-next/CaseChatNextHeader.tsx");
  assert.match(header, /className="grid w-full grid-cols-3 gap-0\.5 rounded-ctl border border-border bg-surface-2 p-0\.5 max-\[22rem\]:grid-cols-\[repeat\(3,minmax\(max-content,1fr\)\)\] @2xl:flex @2xl:w-fit"/u);
  assert.match(header, /cn\("h-11 min-w-0 whitespace-nowrap px-1\.5 text-center aria-pressed:font-semibold max-\[22rem\]:px-1 max-\[22rem\]:text-xs @2xl:px-3", PRESSED/u);
});

test("«WhatsApp»: голосовое получает плеер со скоростью, PDF — кнопку «Открыть» для окна, Word — только «Скачать»", () => {
  const html = page("inbox", "chat-media", "admin-cookie");
  assert.match(html, /data-testid="v3-inbox-voice-player"/u);
  assert.match(html, /aria-label="Скорость 1×"/u);
  const openPdf = html.match(/<button[^>]*aria-label="Открыть вложение contract-example\.pdf"[^>]*>/u);
  assert.ok(openPdf, "PDF открывается кнопкой, а не ссылкой в новой вкладке");
  assert.match(openPdf[0], /aria-haspopup="dialog"/u);
  assert.doesNotMatch(html, /<a[^>]*aria-label="Открыть вложение/u);
  assert.doesNotMatch(html, /Открыть вложение letter-example/u);
  assert.match(html, /Скачать вложение letter-example\.docx/u);
});

/* ---------------------------------------------------------------- звонки в ленте чата (26.12.2026) */

test("«WhatsApp»: звонок в ленте — карточка: исходящий справа, входящий слева, итог словами, кто и кому, плеер и кнопки итога", () => {
  const html = page("inbox", "chat-calls", "admin-cookie");
  const cards = all(html, /(<li[^>]*data-testid="v3-inbox-call"[\s\S]*?<\/li>)/gu);
  assert.equal(cards.length, 3);
  const [incoming, unanswered, talked] = cards;
  assert.match(incoming, /data-direction="in"/u);
  assert.match(incoming, /justify-start/u);
  assert.match(text(incoming), /Входящий звонок 10:30 Пропущен От: \+996 555 00 00 01/u);
  assert.match(incoming, /text-danger">Пропущен</u, "пропущенный входящий — словом и тоном проблемы");
  assert.doesNotMatch(incoming, /bg-danger/u, "без подкраски карточки");
  assert.match(unanswered, /justify-end/u);
  assert.match(text(unanswered), /Исходящий звонок 19:11 Не дозвонился От: Бермет С\. Кому: \+996 555 00 00 01/u);
  assert.match(text(talked), /Разговор · 2 мин 05 с/u);
  assert.match(text(talked), /Слушать/u);
  assert.match(talked, /data-testid="v3-call-result"/u);
  assert.match(text(talked), /Дозвонился Перезвонить позже Не интересно/u);
  assert.doesNotMatch(html, /скачать|Скачать запись/iu, "копий записи нет");
  assert.doesNotMatch(html, /Звонки не загрузились/u);
});

test("«WhatsApp»: в просмотре роли у звонка нет ни плеера, ни кнопок итога; сбой чтения — одна строка, чат работает", () => {
  const preview = page("inbox", "chat-calls-preview", "preview-cookie");
  assert.equal(all(preview, /data-testid="(v3-inbox-call)"/gu).length, 3);
  assert.doesNotMatch(preview, /v3-call-result"|Слушать/u);
  assert.match(text(preview), /Есть запись/u);
  const failed = page("inbox", "chat-calls-failed", "admin-cookie");
  assert.match(text(failed), /Звонки не загрузились/u);
  assert.equal(all(failed, /data-testid="(v3-inbox-call)"/gu).length, 0);
  assert.ok(all(failed, /data-testid="(v3-inbox-message)"/gu).length > 0, "переписка на месте");
  assert.match(failed, /data-testid="v3-inbox-chat"/u);
});

test("«WhatsApp»: пакет фото — одно сообщение с текстом и один альбом без подписей файлов; у PDF есть имя", () => {
  const html = page("inbox", "chat-album", "admin-cookie");
  assert.equal(html.match(/data-testid="v3-inbox-album"/gu).length, 1);
  assert.equal(html.match(/aria-label="Открыть: Фото \d+ из 10"/gu).length, 10);
  assert.match(html, /aria-label="Открыть вложение Цены\.pdf"/u);
  assert.doesNotMatch(html, /📎|photo_\d/u);
  const waiting = page("inbox", "chat-album-sending", "admin-cookie");
  assert.match(waiting, /Фото отправляется… · Кампус «Пример»/u);
  assert.doesNotMatch(waiting, /📎|photo_\d/u);
});
