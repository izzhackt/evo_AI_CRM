// «Новый вид» (решение владельца 27.10.2026), поток «карточка»: карточка лида (`/profile?id=…`) и дела студента
// (`/profile?case=…`) из набора виджетов. Разметка — настоящей сборкой страницы на синтетических данных тех же
// сценариев, что у прежнего вида (tests/e2e/card-next-static-render.cjs --json, отдельный node-процесс); границы
// включения «нового вида» и размеры файлов — по исходникам. Это не живая проверка данных: чтения, права и серверные
// действия страницы те же, их проверяют прежние тесты. Снимки, фокус, 44 px и доступность — тот же harness с
// --screenshots; высота до низа окна и «Помочь с ответом» после загрузки — с --browser-checks (последний тест, Chromium);
// прежний вид байт в байт — прогон `--json` прежних harness до и после (в отчёте потока).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const harness = fileURLToPath(new URL("./e2e/card-next-static-render.cjs", import.meta.url));
const run = (mode) => JSON.parse(execFileSync(process.execPath, [harness, mode], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const pages = new Map(run("--json").map((surface) => [surface.name, surface.html]));
const page = (name) => pages.get(name) ?? assert.fail(`нет сценария ${name}`);
const CASES = [...pages.keys()].filter((name) => name.startsWith("case-"));
const LEADS = [...pages.keys()].filter((name) => name.startsWith("lead-"));
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

test("сценарии собираются: двадцать одно дело (одиннадцать прежних и десять состояний кабинета), девять лидов (один с перепиской) и три исхода «Интересует»", () => {
  assert.equal(CASES.length, 21);
  assert.equal(LEADS.length, 9);
  assert.equal([...pages.keys()].filter((name) => name.startsWith("widget-interest-")).length, 3);
});

test("каждая карточка — рамка нового вида, вкладки-ссылки и виджеты без вложенных карточек; сводка есть у дела, у лида её нет", () => {
  for (const name of [...CASES, ...LEADS]) {
    const html = page(name);
    assert.match(html, /<main class="mx-auto w-full max-w-\[1240px\] px-4 pb-8 pt-4 sm:px-6[^"]*" data-testid="v3-profile-next">/u, name);
    assert.equal([...html.matchAll(/<h1 /gu)].length, 1, `${name}: один h1`);
    // Вкладки — настоящие ссылки `?tab=` с `aria-current`, а не вкладки на месте; прежнего ряда `v3-profile-tabs` нет.
    assert.doesNotMatch(html, /data-testid="v3-profile-tabs"/u, `${name}: прежнего ряда вкладок нет`);
    const nav = html.match(/<nav aria-label="Разделы профиля"[^>]*>[\s\S]*?<\/nav>/u)?.[0] ?? "";
    // У лида без дела раздел один («Обзор»): ряда вкладок нет, «Договор и оплата» — панелью у «Договор».
    if (name.startsWith("case-") || name === "lead-handed") {
      assert.match(nav, /<a [^>]*aria-current="page"[^>]*>Обзор<\/a>/u, `${name}: вкладки-ссылки`);
      // Ряд принимает фокус сам (на него возвращается фокус после ответа на передачу), рамка вкладки внутри (`data-tab-strip`).
      assert.match(nav, /<nav aria-label="Разделы профиля" tabindex="0" data-tab-strip=""/u, `${name}: ряд вкладок принимает фокус`);
    } else assert.equal(nav, "", `${name}: у лида без дела одна вкладка — ряда нет`);
    if (name.startsWith("case-")) assert.match(html, /data-testid="v3-case-summary"/u, `${name}: сводка`);
    else assert.doesNotMatch(html, /data-testid="v3-lead-summary"/u, `${name}: у лида сводки нет, этап и «⋯» стоят у имени`);
    // У дела: сводка, задачи, сведения; у лида: контакт с шагом и поля (переписка и записи — колонка без карточки).
    assert.ok([...html.matchAll(/data-slot="card"/gu)].length >= (name.startsWith("case-") ? 3 : 2), `${name}: страница — набор карточек`);
    assert.doesNotMatch(html, /<aside/u, `${name}: боковой колонки прежнего вида нет`);
  }
});

test("сводка дела — одна строка «Документы · Оплата»; чего нет в данных — того нет на экране", () => {
  // Дело (06.11.2026): этап, «Что дальше» и ОДНА строка под ними; ряда ключевых данных в сводке нет, куратор и направление — в «Сведениях».
  const summaryOf = (name) => {
    const html = page(name);
    const start = html.indexOf('data-testid="v3-case-summary"');
    assert.ok(start > 0, `${name}: сводка есть`);
    return html.slice(start, html.indexOf('data-testid="v3-case-overview"', start));
  };
  for (const name of CASES) {
    const summary = summaryOf(name);
    assert.doesNotMatch(summary, /data-slot="key-facts"/u, `${name}: в сводке дела нет ряда ключевых данных`);
    assert.equal([...summary.matchAll(/data-testid="v3-case-summary-line"/gu)].length <= 1, true, `${name}: одна строка`);
    const facts = page(name);
    const sved = facts.slice(facts.indexOf('data-testid="v3-case-facts"'));
    assert.match(text(sved.slice(0, 1500)), /Куратор/u, `${name}: куратор — в «Сведениях»`);
    assert.match(text(sved.slice(0, 2500)), /Направление/u, `${name}: направление — в «Сведениях»`);
  }
  const line = (name) => text(page(name).match(/data-testid="v3-case-summary-line"[^>]*>([\s\S]*?)<\/p>/u)?.[1] ?? "").trim();
  assert.match(line("case-admin"), /^Документы \d+\/\d+ · Оплата 40%$/u);
  // Дело без доступа к финансам: «Оплаты» в строке нет (а не «0%» и не прочерк).
  assert.doesNotMatch(line("case-direct-case"), /Оплата/u);
  assert.match(text(page("case-admin")), /Оплата 40% оплачено/u);
  // Лид без телефона и почты: ни одной выдуманной строки (фикстура лида даёт телефон и почту — они есть).
  assert.match(page("lead-potential"), /href="tel:\+996000000002"/u);
  assert.match(page("lead-potential"), /href="mailto:lead@example\.invalid"/u);
});

test("лид без ответственного на первом этапе — «Неразобранное»: этап не выбирают, пока некому за него отвечать", () => {
  const html = page("lead-unsorted");
  assert.match(text(html.match(/data-testid="v3-lead-stage"[\s\S]{0,400}/u)?.[0] ?? ""), /Неразобранное/u);
  // Ни выбора этапа, ни слова «распределён»: лида никому не дали. Ведущего назначают здесь же.
  assert.doesNotMatch(html, /<select[^>]*aria-label="Этап"/u);
  assert.doesNotMatch(text(html), /Лид распределён/u);
  assert.match(html, /<select[^>]*aria-label="Ведёт"/u);
});

test("карточка лида (26.12.2026): поля правятся на месте слева, заметка и задача — в колонке справа", () => {
  const early = page("lead-early");
  const fields = early.slice(early.indexOf('data-testid="v3-lead-fields"'));
  // Поля, которые заполняет менеджер, стоят на карточке сразу, без перехода в режим правки.
  for (const label of ["Услуга", "Сумма", "Страна", "Образование", "Английский", "Бюджет"]) assert.match(fields, new RegExp(`>${label}<`, "u"), label);
  assert.match(early, /<select[^>]*aria-label="Этап"/u, "этап меняется прямо у имени");
  assert.match(early, /<select[^>]*aria-label="Ведёт"/u);
  const composer = early.slice(early.indexOf('data-testid="v3-lead-composer"'));
  // Заметка пишется сразу, задача открывается кнопкой рядом; обе — в одной ленте.
  assert.match(composer, /data-testid="v3-lead-note-composer"/u);
  assert.match(composer, /data-testid="v3-lead-task"/u);
  assert.match(text(composer.slice(0, 1800)), /Задача по лиду/u);
  assert.equal(early.split('data-testid="v3-lead-composer"').length - 1, 1, "поле ввода одно");
  // Кнопки «Изменить этап», «Записать следующий шаг» и «Написать» в шапке ушли: всё правится на месте.
  assert.doesNotMatch(early, /data-testid="v3-lead-step-drawer"/u);
});

test("«⋯» у имени: «Портал», закрытие лида; переданному лиду закрывать нечего", () => {
  const menuOf = (name) => {
    const html = page(name);
    const start = html.indexOf('data-testid="v3-lead-actions-menu"');
    assert.ok(start > 0, `${name}: меню «⋯»`);
    return text(html.slice(start, start + 2000));
  };
  assert.match(menuOf("lead-early"), /Портал студента[\s\S]*Закрыть лид/u);
  assert.doesNotMatch(menuOf("lead-handed"), /Закрыть лид/u);
});

test("подтверждение договора и оплаты у лида без дела — кнопка у «Договор»; у лида с делом есть вкладка «Деньги»", () => {
  assert.match(page("lead-early"), /data-testid="v3-lead-payment"[^>]*>Подтвердить договор и оплату</u);
  assert.match(page("lead-early"), /data-testid="v3-lead-contract"/u);
  assert.doesNotMatch(page("lead-handed"), /data-testid="v3-lead-payment"/u);
  assert.match(page("lead-handed"), /<a [^>]*href="[^"]*tab=money[^"]*"[^>]*>Деньги<\/a>/u);
});

test("колонка лида без переписки: все записи на месте от старых к новым, поле заметки под ними; у дела колонки и «Ленты» нет", () => {
  for (const name of CASES) assert.doesNotMatch(page(name), /data-testid="v3-case-feed|id="case-feed|data-testid="v3-lead-feed/u, `${name}: в деле нет ленты`);
  for (const name of [...CASES, ...LEADS]) assert.doesNotMatch(text(page(name)), /Лента/u, `${name}: нет заголовка «Лента»`);
  const many = page("lead-many");
  const list = many.match(/<ol[^>]*data-testid="v3-lead-feed-items">[\s\S]*?<\/ol>/u)?.[0] ?? assert.fail("нет списка записей");
  // Все восемнадцать записей на странице (запись 18 — самая ранняя), новая — последней, как в переписке.
  assert.deepEqual([...list.matchAll(/\(запись (\d+)\)/gu)].map((match) => Number(match[1])), Array.from({ length: 18 }, (_, index) => 18 - index));
  assert.ok(many.indexOf('data-testid="v3-lead-composer"') > many.indexOf(list), "поле заметки и «Задача» — под записями");
});

test("лид с перепиской: колонка — переписка без карточки; заявки с сайта над ней, в строке ответа «Заметка» и «Задача»", () => {
  const chat = page("lead-chat");
  assert.match(chat, /<h2 id="lead-feed-title" tabindex="-1" class="sr-only">Чат<\/h2>/u, "заголовок колонки — только для читалки");
  const composer = chat.match(/<form[^>]*data-testid="v3-inbox-composer"[\s\S]*?<\/form>/u)?.[0] ?? assert.fail("нет поля ответа");
  assert.match(text(composer), /Заметка[\s\S]*Задача/u);
  assert.ok(chat.indexOf("Заявки с сайта · 1") < chat.indexOf(composer), "заявки с сайта — над перепиской");
  assert.match(chat, /<ul[^>]*tabindex="0"[^>]*aria-label="Список заявок с сайта"/u, "длинный список прокручивается и с клавиатуры");
  assert.doesNotMatch(chat, /data-testid="v3-lead-composer"/u, "второго поля ввода нет");
});

test("предупреждения об ошибках и рисках остаются на виду", () => {
  assert.match(text(page("case-needs-curator")), /нужен куратор/u);
  assert.match(text(page("case-needs-curator")), /Назначить куратора/u);
  const unread = page("case-unread");
  assert.match(unread, /<p role="alert" class="t-body-compact text-danger">Не удалось загрузить задачи\. Обновите страницу, чтобы повторить\.<\/p>/u);
  assert.doesNotMatch(text(unread), /События журнала дела сейчас не прочитаны/u, "журнал читает вкладка «История», не «Обзор»");
  assert.match(text(page("case-assign-only")), /Нет доступа к задачам этого дела\./u);
  assert.match(text(page("case-closed-outcome")), /Вернуть в работу/u);
  const calls = page("lead-early-calls-unavailable");
  assert.match(calls, /role="status"[^>]*data-testid="v3-calls-unavailable"/u);
  assert.match(text(calls), /Звонки не загрузились\./u);
  assert.match(text(page("lead-handed")), /Продажа в отчёте в архиве/u);
  // Пока ничего не подтверждено — слово состояния, и действие рядом кнопкой, а не молчание.
  const early = page("lead-early");
  assert.match(early, /data-testid="v3-handoff-empty">договор и первый платёж не подтверждены/u);
});

test("действия карточки те же, что у прежнего вида: главное одно, остальные нейтральные", () => {
  const accept = page("case-curator-accept");
  assert.match(accept, /data-testid="v3-case-actions"/u);
  assert.match(text(accept), /Принять дело/u);
  assert.match(text(accept), /Написать/u);
  assert.match(text(accept), /Задача по делу/u);
  const potential = page("lead-potential");
  assert.match(potential, /data-testid="v3-lead-actions"/u);
  assert.match(potential, /data-testid="v3-lead-primary"[^>]*>Оформить продажу</u);
  assert.match(text(potential), /Задача по лиду/u);
  // Красная заливка (`bg-primary` у кнопки) — только у главного действия страницы.
  assert.equal([...potential.matchAll(/data-variant="default"/gu)].length, 0, "кнопок набора с красной заливкой нет: красная — прежняя кнопка действия");
});

test("якоря и цели фокуса прежнего вида на месте: на них ссылаются события ленты и панели ответа", () => {
  const admin = page("case-admin");
  assert.doesNotMatch(admin, /id="case-feed"/u, "ленты на «Обзоре» дела нет");
  for (const id of ["case-header", "case-facts", "case-tasks"]) assert.match(admin, new RegExp(`id="${id}"`, "u"), id);
  assert.doesNotMatch(admin, /id="sales-data"|id="sale-conditions"|Данные продажи/u, "«Данных продажи» на «Обзоре» дела нет (03.12.2026)");
  // Кабинет студента (03.12.2026) — своя карточка с якорем, на который ведёт значок шапки; группы «portal-access» больше нет.
  assert.match(page("case-cabinet-never"), /id="case-cabinet"/u);
  assert.doesNotMatch(admin, /id="portal-access"/u);
  // Фокус после ответа на передачу и после «Повторить» у звонков.
  assert.match(admin, /<h2[^>]*id="case-tasks-title"[^>]*tabindex="-1"/u);
  const lead = page("lead-early-calls-unavailable");
  assert.match(lead, /<h2[^>]*id="lead-feed-title"[^>]*tabindex="-1"/u);
  assert.match(lead, /id="sale-conditions"/u);
  assert.match(lead, /data-testid="v3-lead-overview"/u);
});

test("пояснения ушли за «?»: на экране нет подсказки набора номера и ссылок-дублей вкладок", () => {
  const dial = page("lead-early-dial");
  assert.doesNotMatch(dial, /v3-dial-hint/u);
  assert.match(dial, /<button[^>]*aria-label="Пояснение: набор номера"/u);
  // Номер и есть кнопка звонка: имя для читалки — «Позвонить <номер>».
  assert.match(dial, /<button[^>]*aria-label="Позвонить \+996 000 00 00 02"[^>]*data-testid="v3-dial-button"/u);
  for (const name of CASES) {
    const visible = text(page(name));
    for (const word of ["Открыть документы", "Открыть вузы и программы", "Открыть переписку", "Открыть договор и оплату"]) {
      assert.ok(!visible.includes(word), `${name}: нет «${word}»`);
    }
  }
});

test("«Интересует»: значение, сбой словами, и нет строки, когда направление не выбрано", () => {
  assert.match(page("widget-interest-value"), /data-testid="v3-lead-interest">Малайзия</u);
  assert.match(page("widget-interest-error"), /role="alert"[^>]*>не прочитано</u);
  assert.doesNotMatch(text(page("widget-interest-none")), /Интересует/u);
  for (const name of ["widget-interest-value", "widget-interest-error", "widget-interest-none"]) assert.match(page(name), /data-testid="v3-lead-facts"/u);
});

test("«Новый вид» страницы единственный (#1327), данные и права не меняются", () => {
  const source = read("src/app/(staff)/profile/page.tsx");
  assert.doesNotMatch(source, /isNextUi/u);
  // Части прежнего вида строятся одним и тем же вызовом, признак в них не передаётся.
  assert.match(source, /caseWorkParts\(\{\s*actor,/u);
  assert.doesNotMatch(source, /nextUi[^;\n]*caseWorkParts|caseWorkParts\([^)]*nextUi/u);
  assert.match(source, /const caseNext = caseParts\?\.next \? caseNextParts\(caseParts\.next, caseParts\.actions, tab\) : null;\n\s+const nextParts = caseNext \?\? \(leadParts \? leadNextParts\(leadParts\.next\) : null\);/u);
  assert.match(source, /nextUi=\{nextParts !== null\}/u);
  // «Новый вид» рисует рамку и у закрытого лида и «не найден» (поток «card-tabs»).
  assert.match(source, /const nextCard = nextParts !== null \|\| closedLead !== null \|\| invalidIdentityShape \|\| missing;/u);
  assert.match(source, /return nextCard \? \(\s*<ProfileNextShell[^>]*>\{content\}<\/ProfileNextShell>\s*\) : \(\s*<PartShell title=\{title\}/u);
  assert.match(source, /caseHeader=\{nextParts\?\.header \?\? caseParts\?\.header \?\? leadParts\?\.header \?\? undefined\}/u);
  // Данные страницы читаются теми же вызовами: в странице не добавилось ни одного чтения.
  const reads = [...source.matchAll(/\b(read[A-Z]\w+|loadV3ProfileRoute|loadStudentsCoverage|listStudentPortalActiveCurators)\(/gu)].map((match) => match[1]);
  assert.ok(!reads.some((name) => /Next|Interest/u.test(name)), "чтений нового вида в странице нет");
});

test("новый вид не читает и не пишет сам: в виджетах нет серверных действий, источников и Supabase", () => {
  const dir = "src/components/staff/profile/next";
  for (const file of readdirSync(new URL(`../${dir}`, import.meta.url)).filter((name) => name.endsWith(".tsx"))) {
    const source = read(`${dir}/${file}`);
    const imports = [...source.matchAll(/from "([^"]+)"/gu)].map((match) => match[1]);
    for (const path of imports) {
      assert.doesNotMatch(path, /supabase|-actions$|\/server\/|repository|platform-guards/u, `${file}: ${path}`);
      // Единственное чтение — «Интересует», прежним читателем прежней строки.
      if (/-source$|LeadInterestFact$/u.test(path)) assert.ok(file === "LeadSideFacts.tsx" && path === "../LeadInterestFact", `${file}: ${path}`);
    }
    assert.doesNotMatch(source, /"use server"/u, file);
    // Файл UI — до 150 строк (CLAUDE.md, «Интерфейс CRM: правила архитектуры», п. 4).
    assert.ok(source.split("\n").length <= 150, `${file}: ${source.split("\n").length} строк`);
  }
});

test("«Обращения студента» убраны из карточки сотрудника: ни один сценарий дела их не рисует; панель кабинета студента осталась и не знает про новый вид", () => {
  // Поведение: настоящая страница дела (все сценарии, в том числе читатель «Ждут куратора») без блока и без строки «нет доступа».
  assert.ok(CASES.length > 0, "сценарии дела собраны");
  for (const name of CASES) assert.doesNotMatch(page(name), /Обращения студента|v3-case-help|Нет доступа к обращениям/u, `${name}: блока обращений нет`);
  for (const file of ["src/components/staff/profile/CaseHelpPanel.tsx", "src/components/staff/profile/CaseHelpWorkspace.tsx"]) {
    const source = read(file);
    assert.doesNotMatch(source, /NamedCard|\bcard\s*=\s*false|\bcard\?:|\bcard=\{|from "\.\/next\//u, `${file}: ни NamedCard, ни свойства card, ни импортов из next/`);
  }
});

test("прежний вид не тронут признаком: вкладки профиля, шапка дела и «Лента» лида без `nextUi` рисуются как раньше", () => {
  const profile = read("src/components/staff/profile/Profile.tsx");
  assert.match(profile, /<QueueTabStrip label="Разделы профиля" focusable testId="v3-profile-tabs">/u);
  assert.match(profile, /nextUi = false,/u);
  assert.match(profile, /tabs\.length > 1 && nextUi \? \(\s*<SectionTabs/u);
  // Пояснение «Подтверждение вручную» — абзацем в прежнем виде и за «?» в новом.
  // В «Новом виде» (поток «card-tabs») это карточка набора с пояснением за «?»; прежний раздел - тот же текст, что был.
  assert.match(profile, /<section id=\{LEAD_GATE_ANCHOR\} aria-labelledby=\{`\$\{LEAD_GATE_ANCHOR\}-title`\} className="max-w-3xl scroll-mt-4" data-testid="v3-lead-gate">\s*<h2 id=\{`\$\{LEAD_GATE_ANCHOR\}-title`\} className="t-section text-fg">Подтверждение вручную<\/h2>\s*<p className="mt-1 t-body-compact text-fg-2">/u);
  assert.match(profile, /<NamedCard title="Подтверждение вручную" id=\{LEAD_GATE_ANCHOR\} testId="v3-lead-gate"\s*help="Для передачи в поступление/u);
  // Шапка дела: без `bare` линии сверху и снизу ряда прежние.
  assert.match(read("src/components/staff/profile/CaseHeader.tsx"), /input\.bare \? "grid grid-cols-1 sm:flex sm:flex-wrap" : "grid grid-cols-1 border-y border-border sm:flex sm:flex-wrap"/u);
});

test("замечания ревью: «Передача» считает колонки по своей карточке, шапка без второй линии", () => {
  // «Передача» в левой колонке (21 rem): своя `@container`, иначе полоса из пяти колонок считается по ширине страницы.
  for (const name of ["lead-handed", "lead-potential"]) {
    assert.match(page(name), /class="[^"]*@container[^"]*"[^>]*data-testid="v3-lead-handoff"/u, `${name}: «Передача» - своя @container`);
  }
  // «Назначить куратора» внутри сводки: своей нижней линии у обёртки нет (линия карточки одна); вне сводки - прежняя.
  const needs = page("case-needs-curator");
  const header = needs.slice(needs.indexOf('data-testid="v3-case-header"'), needs.indexOf("Назначить куратора"));
  assert.doesNotMatch(header, /border-b border-border pb-3/u);
  assert.match(read("src/components/staff/profile/CaseHeader.tsx"), /className=\{input\.bare \? undefined : "border-b border-border pb-3"\}/u);
  // 44 px цели телефона и «Сменить» выходят за строку (`-my-3`), только в новом виде; прежняя строка «Направление» не тронута.
  assert.match(page("lead-potential"), /<a href="tel:\+996000000002" class="flex min-h-11 w-full/u);
  assert.match(read("src/components/staff/profile/next/CaseNext.tsx"), /caseFactValues\(source\.overview, \{ links: false, flush: true \}\)/u);
  assert.match(read("src/components/staff/profile/CaseDirection.tsx"), /className=\{flush \? `\$\{FACT_ACTION\} -my-3` : FACT_ACTION\}/u);
  assert.match(read("src/components/staff/profile/CaseOverview.tsx"), /requestId=\{input\.directionAction\.requestId\} flush=\{options\.flush\}/u);
});

test("панель отдаёт чужому обработчику решать, куда вернуть фокус; вкладки профиля берут `focusable`", () => {
  // Возврат фокуса остался прежним для Esc и крестика: `DetailSheet` зовёт чужой обработчик первым и уважает `preventDefault`.
  assert.match(read("src/components/kit/DetailSheet.tsx"), /onCloseAutoFocus\?\.\(event\);[\s\S]*?if \(event\.defaultPrevented\) return;/u);
  assert.match(read("src/components/staff/profile/Profile.tsx"), /<SectionTabs\s+label="Разделы профиля"\s+focusable\s+value=\{current\}/u);
  assert.match(read("src/components/kit/SectionTabs.tsx"), /<QueueViewTabs\s+label=\{label\}\s+focusable=\{focusable\}/u);
  assert.match(read("src/components/staff/queue/QueueViewTabs.tsx"), /<QueueTabStrip id=\{id\} label=\{label\} focusable=\{focusable\}>/u);
});

test("в Chromium: лид в две колонки — страница не прокручивается, поле ответа у низа окна; в переписке есть «Помочь с ответом»", (t) => {
  const { results, skip } = run("--browser-checks");
  if (skip) return t.skip(skip);
  assert.ok(results.length > 0, "проверки выполнены");
  assert.deepEqual(results.filter((result) => !result.ok), []);
});

test("шапка дела на телефоне: строка «Документы · Оплата» скрыта только на «Обзоре», где те же числа есть в «Сведениях»", () => {
  const card = readFileSync(new URL("../src/components/staff/profile/next/SummaryCard.tsx", import.meta.url), "utf8");
  assert.match(card, /summaryFromSm \? "border-t border-border py-3 max-sm:hidden" : "border-t border-border py-3"/u);
  const caseNext = readFileSync(new URL("../src/components/staff/profile/next/CaseNext.tsx", import.meta.url), "utf8");
  assert.match(caseNext, /export const CASE_SUMMARY_REPEATED_ON = \["overview"\] as const;/u);
  assert.match(caseNext, /summaryFromSm=\{tab !== null && \(CASE_SUMMARY_REPEATED_ON as readonly string\[\]\)\.includes\(tab\)\}/u);
  const page = readFileSync(new URL("../src/app/(staff)/profile/page.tsx", import.meta.url), "utf8");
  assert.match(page, /caseNextParts\(caseParts\.next, caseParts\.actions, tab\)/u);
});

test("«Предложить шаг» (383): кнопка без шага, строка предложения с «Принять» и «Не то», блока «Передача» в «Обзоре» нет", () => {
  const empty = page("case-agent-empty");
  assert.match(empty, /data-testid="v3-agent-suggest"[^>]*>Предложить шаг</u, "шага нет: кнопка «Предложить шаг»");
  assert.doesNotMatch(empty, /data-testid="v3-agent-suggestion"/u);
  assert.doesNotMatch(empty, /v3-case-handoff|Собрать передачу/u, "блока «Передача» в «Обзоре» дела нет");

  const suggested = page("case-agent-suggestion");
  const row = suggested.slice(suggested.indexOf('data-testid="v3-agent-suggestion"'));
  assert.match(row, /Агент предлагает · Куратор Китай/u);
  assert.match(row, /data-testid="v3-agent-suggestion-text"[^>]*>Запросить у студента скан загранпаспорта и аттестата</u);
  assert.match(row, /срок: <time dateTime="2026-09-25"/u);
  assert.match(row, /исполнитель: Айгүл Осмонова/u);
  assert.match(row, /data-testid="v3-agent-suggestion-reason"[^>]*>Почему: В деле нет скана паспорта/u);
  assert.match(row, />Принять<\/button>[\s\S]*>Не то<\/button>/u);
  assert.doesNotMatch(suggested, /data-testid="v3-agent-suggest"/u, "пока предложение висит, кнопки «Предложить шаг» нет");

  // Шаг уже задан: предложение не показывается, кнопки нет.
  const set = page("case-agent-step-set");
  assert.doesNotMatch(set, /data-testid="v3-agent-suggestion"|data-testid="v3-agent-suggest"/u);
  // Дела без агентских данных (читатель «Ждут куратора», прежние сценарии): ни кнопок.
  for (const name of ["case-admin", "case-assign-only", "case-closed-outcome"]) {
    assert.doesNotMatch(page(name), /v3-agent-suggest|v3-case-handoff/u, name);
  }
});
