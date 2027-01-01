import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { partnerPacketHref, universityRows } from "../src/components/staff/profile/university-programs-view.ts";
import { APPLICATION_PATH_STEPS, applicationPathStep, applicationPathWord } from "../src/lib/v3/wording.ts";

/**
 * Э8.2 «Вузы и программы» (решение владельца 28.09.2026, docs/PLAN_CHANGES.md
 * «Э8: срезы по итоговой критике»). Логика строк проверяется напрямую,
 * разметка — настоящей сборкой вкладки (`caseWorkParts` + `Profile` +
 * `UniversityProgramsView`) с синтетическими данными
 * (tests/e2e/case-route-static-render.cjs --json) в отдельном node-процессе.
 * Поведение в браузере с настоящим React — `--client` того же файла. Права и
 * данные решает сервер; этот тест их не проверяет.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const surfaces = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/case-route-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)).map((surface) => [surface.name, surface.html]));
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** Разметка без скрытого: свёрнутых `<details>`, закрытых `<dialog>`, `hidden` и всплывающих меню. */
function visible(html) {
  let out = html;
  const rules = [
    ["details", /<details(?![^>]*\b(?:open|data-folded)\b)[^>]*>/u],
    ["dialog", /<dialog(?![^>]*\bopen\b)[^>]*>/u],
    ["section", /<section[^>]*\bhidden=""[^>]*>/u],
    ["div", /<div[^>]*\bpopover="auto"[^>]*>/u],
  ];
  for (const [tag, open] of rules) {
    for (let match = open.exec(out); match; match = open.exec(out)) {
      let depth = 0;
      let index = match.index;
      const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gu");
      tags.lastIndex = index;
      for (let next = tags.exec(out); next; next = tags.exec(out)) {
        depth += next[1] ? -1 : 1;
        if (depth === 0) { index = tags.lastIndex; break; }
      }
      // Закрывающий тег свёрнутого `<details>` оставляется — его `<summary>` виден.
      out = tag === "details"
        ? `${out.slice(0, match.index)}${out.slice(match.index, index).match(/^<details[^>]*>\s*<summary[\s\S]*?<\/summary>/u)?.[0].replace("<details", "<details data-folded") ?? ""}</details>${out.slice(index)}`
        : `${out.slice(0, match.index)}${out.slice(index)}`;
    }
  }
  return out;
}

// --- логика строк ------------------------------------------------------------

const NOW = new Date("2026-09-23T06:00:00.000Z"); // 12:00 по Бишкеку
const CASE = "cccccccc-2222-4222-8222-000000000001";
const id = (n) => `66666666-5555-4555-8555-${String(n).padStart(12, "0")}`;
function application(n, fields = {}) {
  return {
    universityApplicationId: id(n), version: "1", studentCaseId: CASE, institutionName: fields.institution ?? `Вуз ${n}`,
    programName: fields.program ?? null, isPrimary: fields.primary ?? false, universityDeadlineOn: fields.deadline ?? null,
    country: fields.country ?? null, degree: fields.degree ?? null, status: fields.status ?? "preparation",
    latestEvidenceReference: null, intake: "2027", createdByDisplayName: fields.addedBy ?? null,
  };
}
function preparation(n, fields = {}) {
  return {
    applicationId: id(n), studentCaseId: CASE, institutionId: "i", programId: "p",
    applicationStatus: fields.status ?? "preparation", applicationVersion: "1",
    intakeLabel: fields.intake ?? null, universityDeadlineOn: fields.deadline ?? null,
    content: { name: fields.name ?? `Каталог ${n}`, country: "MY", programs: [{ id: "p", title: "Программа каталога",
      intakes: [] }] },
  };
}

test("the path words: вариант → заявка подана → решение, one status word for the current step", () => {
  assert.deepEqual([...APPLICATION_PATH_STEPS], ["вариант", "заявка подана", "решение"]);
  const cases = {
    preparation: [0, "вариант"], ready: [0, "готова к подаче"], submitted: [1, "заявка подана"], under_review: [1, "на рассмотрении"],
    offer: [2, "получен оффер"], rejected: [2, "отказ вуза"], enrolled: [2, "зачислен"], withdrawn: [null, "отозвана"], closed: [null, "закрыта"],
  };
  for (const [status, [step, word]] of Object.entries(cases)) {
    assert.equal(applicationPathStep(status), step, status);
    assert.equal(applicationPathWord(status), word, status);
  }
  assert.equal(applicationPathWord("unknown_key"), null, "an unknown key is never shown raw");
  assert.equal(applicationPathStep(null), null);
});

test("one row per university: an application and its catalogue preparation merge, main first, orphans last", () => {
  const rows = universityRows([
    application(1, { institution: "Ручной вуз", country: "CN", degree: "bachelor", addedBy: "Сотрудник" }),
    application(2, { institution: "Имя из заявки", primary: true }),
  ], [preparation(2, { name: "Имя из каталога" }), preparation(3, { name: "Без строки заявки" })], NOW, { [id(1)]: "сентябрь 2027", [id(3)]: null });
  assert.deepEqual(rows.map((row) => row.university), ["Имя из каталога", "Ручной вуз", "Без строки заявки"]);
  const [main, manual, orphan] = rows;
  assert.equal(main.primary, true);
  assert.equal(main.program, "Программа каталога");
  assert.equal(main.intake, null, "no intake unless the counselor filled it for this application (nothing from the catalogue or the case)");
  assert.deepEqual(manual.facts, ["Китай", "Бакалавриат"]);
  assert.equal(manual.addedBy, "Сотрудник");
  assert.equal(manual.intake, "сентябрь 2027", "the application's own «Набор» from the intakes map");
  assert.equal(orphan.intake, null, "a null in the map is no intake");
  assert.equal(orphan.application, null);
  assert.equal(orphan.applicationId, id(3));
  assert.deepEqual(orphan.facts, ["Малайзия"]);
});

test("a choice without an application row in the read shows the application «Набор» and deadline from the choice read", () => {
  const [orphan] = universityRows([], [preparation(3, { intake: "сентябрь 2027", deadline: "2026-11-30" })], NOW);
  assert.equal(orphan.intake, "сентябрь 2027");
  assert.equal(orphan.deadline.dateTime, "2026-11-30");
  const [listed] = universityRows([application(3, { deadline: "2026-09-23" })], [preparation(3, { deadline: "2026-11-30" })], NOW);
  assert.equal(listed.deadline.dateTime, "2026-09-23", "the application row stays the source when it is read");
});

test("the deadline: only the application's own deadline, Bishkek day, a word only before submission", () => {
  const [catalogue] = universityRows([application(1)], [preparation(1)], NOW);
  assert.equal(catalogue.deadline, null, "no deadline from the catalogue (intakes left the catalogue, 04.12.2026)");
  const [own] = universityRows([application(1, { deadline: "2026-09-23" })], [preparation(1)], NOW);
  assert.deepEqual({ ...own.deadline }, { dateTime: "2026-09-23", text: "23.09", word: { text: "сегодня", tone: "today" } });
  const [late] = universityRows([application(1, { deadline: "2026-09-18", status: "ready" })], [], NOW);
  assert.deepEqual({ ...late.deadline.word }, { text: "прошёл 5 дн", tone: "overdue" });
  const [submitted] = universityRows([application(1, { deadline: "2026-09-18", status: "submitted" })], [], NOW);
  assert.equal(submitted.deadline.word, null, "after submission the deadline is a date, not an alarm");
  const [nextYear] = universityRows([application(1, { deadline: "2027-01-15" })], [], NOW);
  assert.equal(nextYear.deadline.text, "15.01.27", "the year only when it is not the current one");
  const [none] = universityRows([application(1)], [], NOW);
  assert.equal(none.deadline, null);
});

test("tones: offer and enrolment are ok, a university rejection is the only red word", () => {
  const rows = universityRows(["offer", "enrolled", "rejected", "withdrawn", "submitted"].map((status, n) => application(n + 1, { status })), [], NOW);
  assert.deepEqual(rows.map((row) => row.tone), ["ok", "ok", "danger", "neutral", "neutral"]);
  assert.equal(partnerPacketHref("/profile?case=c&tab=route&returnTo=%2F", id(1)),
    `/profile?case=c&tab=route&returnTo=%2F&panel=packets&packet_application=${id(1)}#partner-packets`);
});

// --- разметка вкладки ----------------------------------------------------------

test("one list, one add button: the catalogue is the page's main action unless «Принять дело» is", () => {
  for (const name of ["empty", "one-variant", "decision", "many"]) {
    const html = visible(surfaces.get(name));
    const reds = [...html.matchAll(/<(?:button|a)\b[^>]*class="[^"]*\bbg-accent\b[^"]*"[^>]*>/gu)];
    assert.equal(reds.length, 1, `${name}: exactly one solid red action`);
    assert.match(reds[0][0], /data-testid="v3-catalog-preparation-launcher"/u, `${name}: it is «Вуз из каталога»`);
    assert.match(text(html), /Вузы и программы Вуза нет в каталоге\? Добавить вручную Вуз из каталога/u, `${name}: the manual entry is a quiet link before the button`);
    assert.doesNotMatch(html, /Приём дела|v3-handoff-acknowledgement|Выбрать программу и набор из каталога|title="Заявки"/u, `${name}: no case-acceptance card, no second catalogue entry`);
  }
  const accept = visible(surfaces.get("accept"));
  assert.equal([...accept.matchAll(/class="[^"]*\bbg-accent\b[^"]*"/gu)].length, 1, "accept: one red — «Принять дело» in the header");
  assert.match(accept, /data-testid="v3-case-primary"/u);
  assert.match(accept, /<button[^>]*class="v3-raised [^"]*bg-surface[^"]*"[^>]*data-testid="v3-catalog-preparation-launcher"/u, "accept: the catalogue button is neutral");
  assert.doesNotMatch(accept, /<h3 class="t-section[^"]*">Приём дела<\/h3>/u, "accept: no «Приём дела» card on the case page");
  // Страница лида (`?id=`): у заголовка «Принять дело» нет, ответить можно только здесь.
  const lead = visible(surfaces.get("lead"));
  assert.match(lead, /id="handoff-acknowledgement"[\s\S]*?Принять дело/u, "lead: «Приём дела» stays");
  assert.match(lead, /<button[^>]*class="v3-raised [^"]*bg-surface[^"]*"[^>]*data-testid="v3-catalog-preparation-launcher"/u, "lead: the catalogue button is neutral");
  assert.match(surfaces.get("empty"), /data-testid="v3-universities-empty">Вузов пока нет\. Добавленный вуз — это вариант, а не подача документов\.<\/p>/u);
  assert.doesNotMatch(surfaces.get("empty"), /id="partner-packets"/u, "empty: no packets panel — nothing to build a packet from");
  // Телефон: главная кнопка первой, тихая ссылка под ней; с 48rem ссылка — перед кнопкой в строке.
  assert.match(surfaces.get("decision"), /<div class="order-last flex flex-wrap items-center gap-x-1\.5 t-body-compact text-fg-2 @min-\[48rem\]\/unis:order-none"><span>Вуза нет в каталоге\?<\/span>/u);
});

test("a row: university · program, the path with one chip, the own deadline and who added it", () => {
  const html = surfaces.get("decision");
  const rows = [...html.matchAll(/<li class="py-3" data-testid="v3-profile-application"[\s\S]*?(?=<li class="py-3" data-testid="v3-profile-application"|<\/ul>)/gu)].map(([row]) => row);
  assert.equal(rows.length, 3);
  const [main, submitted, decided] = rows.map((row) => text(visible(row)));
  assert.match(rows[0], /data-primary="true"/u);
  assert.match(main, /^Шанхайский университет ★ основной Международная торговля Китай · Бакалавриат · Добавил: Айгүл Осмонова вариант — шаг 1 из 3: вариант, заявка подана, решение Документы программы \?$/u, "правило отправки — за «?» рядом с разделом; ни набора, ни срока из каталога");
  // Порядок чтения: путь и срок — до подтверждения и партнёра (на телефоне это и порядок строк).
  assert.match(submitted, /Добавил: Айгүл Осмонова заявка подана — шаг 2 из 3: вариант, заявка подана, решение Срок подачи 30\.09 Подтверждение: Номер заявления 0000 \(синтетика\)$/u);
  assert.match(decided, /получен оффер — шаг 3 из 3: вариант, заявка подана, решение Срок подачи 15\.08 Партнёр: Партнёр «Синтетика» · Решение: Оффер № 0000 Ссылка партнёра \(откроется в новой вкладке\)$/u);
  assert.match(rows[1].replaceAll("&#x27;", "'"), /\[grid-template-areas:'main_menu'_'path_path'_'more_more'\][^"]*@min-\[48rem\]\/unis:\[grid-template-areas:'main_path_menu'_'more_path_menu'\]/u);
  assert.doesNotMatch(rows[0], /more_more|\[grid-area:more\]/u, "a row without evidence or partner has no second area");
  // Строка называет только текущий шаг — одним словом-чипом; весь путь у каждой строки был бы тем же и остаётся читалке.
  for (const row of rows) assert.equal([...row.matchAll(/class="v3-chip t-caption"/gu)].length, 1);
  for (const row of rows) assert.doesNotMatch(visible(row), /→/u, "no repeated three-step path");
  assert.match(rows[1], /<p class="t-meta" data-step="1"><span class="v3-chip t-caption" data-tone="neutral">заявка подана<\/span><span class="sr-only"> — шаг 2 из 3: вариант, заявка подана, решение<\/span><\/p>/u);
  assert.match(rows[2], /<span class="v3-chip t-caption" data-tone="ok">получен оффер<\/span>/u);
  assert.match(rows[1], /<time dateTime="2026-09-30" class="font-mono tabular-nums text-fg">30\.09<\/time>/u, "the application's own deadline stays");
  // «⋯»: три формы строки и пакет партнёру; формы стоят скрытыми под строкой.
  assert.match(rows[1], /aria-label="Ещё: Университет Малайи"[\s\S]*?>Параметры заявки<[\s\S]*?>Набор и срок подачи<[\s\S]*?>Отметить статус<[\s\S]*?>Партнёр и решение<[\s\S]*?href="[^"]*&amp;panel=packets&amp;packet_application=66666666-5555-4555-8555-000000000002#partner-packets"[^>]*>Пакет партнёру</u);
  assert.match(text(visible(rows[1])), /Компьютерные науки · Набор: сентябрь 2027/u, "the counselor's «Набор» sits on the secondary line");
  assert.match(rows[1], /name="intake_label"[^>]*maxLength="120"|maxLength="120"[^>]*name="intake_label"/u);
  assert.equal([...rows[1].matchAll(/name="university_deadline_on"/gu)].length, 2, "the deadline: one hidden copy in the details form, one date input in the intake form");
  assert.doesNotMatch(rows[0], /Набор:/u, "no «Набор» when none is set");
  for (const panel of ["details", "intake", "status", "partner"]) assert.match(rows[1], new RegExp(`<section hidden="" [^>]*data-row-panel="${panel}"`, "u"));
  assert.match(rows[1], /<form[^>]*>[\s\S]*?name="application_id" value="66666666-5555-4555-8555-000000000002"[\s\S]*?<select name="status" required=""/u);
  const many = surfaces.get("many");
  assert.match(text(visible(many)), /Карлов университет Медицина Чехия · Магистратура · Добавил: Айгүл Осмонова отозвана/u, "off the path: only the status word");
  assert.match(text(visible(many)), /Университет Цинхуа Архитектура Китай вариант — шаг 1 из 3: вариант, заявка подана, решение Документы программы/u, "a catalogue choice: no intake and no catalogue deadline");
  assert.match(many, /<span class="v3-due t-caption" data-due="today">сегодня<\/span>/u);
  assert.match(many, /<span class="v3-due t-caption" data-due="overdue">прошёл 5 дн<\/span>/u);
  assert.match(many, /<span class="v3-chip t-caption" data-tone="danger">отказ вуза<\/span>/u);
  // Подготовка без строки заявки: «⋯» нет — формам нужна строка заявки.
  const orphan = many.slice(many.lastIndexOf('data-testid="v3-profile-application"'));
  assert.doesNotMatch(orphan.slice(0, orphan.indexOf("</li>")), /popovertarget/u);
});

test("«Начать подготовку» without the Portal is unavailable and says why next to it; a saved preparation still opens", () => {
  const buttons = (html) => [...html.matchAll(/<button\b([^>]*)>([^<]+)<\/button>/gu)].map(([, attributes, label]) => ({ attributes, label }));
  const closed = surfaces.get("programs-portal-closed");
  const reason = closed.match(/<p id="([^"]+)"[^>]*>Начать подготовку можно после открытия Портала на «Обзоре» дела\.<\/p>/u);
  assert.ok(reason, "the reason is written next to the buttons");
  const [saved, fresh] = buttons(closed);
  assert.deepEqual([saved.label, fresh.label], ["Открыть подготовку", "Начать подготовку"]);
  assert.doesNotMatch(saved.attributes, /disabled=""/u, "an existing choice reopens without the Portal");
  assert.match(fresh.attributes, /disabled=""/u);
  assert.ok(fresh.attributes.includes(`aria-describedby="${reason[1]}"`), "the disabled button points at the reason");
  for (const name of ["programs-portal-open", "programs-portal-unknown"]) {
    const html = surfaces.get(name);
    assert.doesNotMatch(html, /после открытия Портала|disabled=""|aria-describedby/u, name);
    assert.deepEqual(buttons(html).map((button) => button.label), ["Открыть подготовку", "Начать подготовку"], name);
  }
});

test("a university of a country the database refuses offers no new preparation and says only that", () => {
  const html = surfaces.get("programs-country-unsupported");
  const reason = html.match(/<p id="([^"]+)"[^>]*>Для этой страны пока доступно ручное добавление заявки\.<\/p>/u);
  assert.ok(reason, "the reason is written next to the buttons");
  assert.doesNotMatch(html, /после открытия Портала/u, "opening the Portal would not help, so it is not suggested");
  const [saved, fresh] = [...html.matchAll(/<button\b([^>]*)>([^<]+)<\/button>/gu)].map(([, attributes, label]) => ({ attributes, label }));
  assert.doesNotMatch(saved.attributes, /disabled=""/u);
  assert.equal(fresh.label, "Начать подготовку");
  assert.match(fresh.attributes, /disabled=""/u);
  assert.ok(fresh.attributes.includes(`aria-describedby="${reason[1]}"`), "the disabled button points at the reason");
});

test("an application confirmation that is a web address is a new-tab link; anything else stays text", () => {
  const html = surfaces.get("many");
  const address = "https://example.invalid/confirmation/0001";
  assert.match(html, new RegExp(`<a href="${address}" target="_blank" rel="noopener noreferrer"[^>]*>${address}<span class="sr-only">`, "u"));
  assert.doesNotMatch(html, /href="javascript:/iu);
  assert.match(html, /<p [^>]*>[^<]*javascript:alert\(1\)<\/p>/u);
});

test("disclosures: one chevron style, 44 px, no red summaries; anchors and proof addresses stay", () => {
  const html = surfaces.get("decision");
  assert.match(html, /<section id="applications" aria-labelledby="applications-title" class="@container\/unis scroll-mt-4" data-testid="v3-profile-admissions-workspace">/u);
  assert.match(html, /<section id="preparation-66666666-5555-4555-8555-000000000001" class="v3-staff-disclosures mt-1 scroll-mt-6" aria-label="Подготовка по выбранной программе"><button type="button" class="group [^"]*min-h-11[^"]*" aria-expanded="false" aria-controls="preparation-66666666-5555-4555-8555-000000000001-documents">Документы программы<svg[^>]*class="[^"]*group-aria-expanded:rotate-180/u);
  // scripts/lib/document-package-browser-proof.mjs: `<details id="partner-packets">` и `:scope > summary`.
  assert.match(html, /<details class="group scroll-mt-4 border-b border-border" id="partner-packets"><summary class="flex min-h-12 [^"]*">[\s\S]*?Пакеты документов партнёру[\s\S]*?group-open:rotate-180/u);
  assert.match(html, /data-testid="v3-application-create-launcher"[^>]*>Добавить вручную<\/button>/u);
  for (const [name, surface] of surfaces) {
    assert.doesNotMatch(surface, /<summary[^>]*\btext-accent\b/u, `${name}: no red-accent summary`);
    for (const [summary] of surface.matchAll(/<summary\b[^>]*>/gu)) assert.match(summary, /min-h-1[12]/u, `${name}: ${summary}`);
  }
  // «⋯ → Пакет партнёру»: панель открыта, заявка выбрана; подтверждение пакета — тёмное, не красное.
  const packet = surfaces.get("packet");
  assert.match(packet, /<details class="group scroll-mt-4 border-b border-border" id="partner-packets" open="">/u);
  assert.match(packet, /<option value="66666666-5555-4555-8555-000000000003" selected="">Чжэцзянский университет · Экономика<\/option>/u);
  assert.match(packet, /<button class="[^"]*\bbg-fg\b[^"]*" disabled="">Зафиксировать пакет<\/button>/u);
});

test("the page wires the tab address and a validated packet preselection; reads stay separate", () => {
  const page = read("src/app/(staff)/profile/page.tsx");
  assert.match(page, /<UniversityProgramsTab actor=\{actor\} draft=\{view\.details\} routeHref=\{hrefFor\("route"\)\}/u);
  assert.match(page, /packetApplicationId=\{singleSearchParam\(params\.packet_application\) \?\? null\}/u);
  const tab = read("src/components/staff/profile/UniversityProgramsTab.tsx");
  assert.match(tab, /readApplicationPartnerDetails\(actor, caseId\)\.catch\(\(\) => \[\]\)/u);
  assert.match(tab, /readStaffPreparationsAction\(caseId\)\.catch\(/u);
  assert.match(tab, /readPartnerPackets\(actor, caseId\)\.catch\(\(\) => null\)/u);
  assert.match(tab, /if \(!caseId \|\| actor\.presentationRole === "sales"\) return null;/u, "the sales presentation role still sees nothing here");
  assert.match(tab, /applications\.some\(\(application\) => application\.id === packetApplicationId\) \? packetApplicationId : null/u, "only an application of this case is preselected");
  assert.match(tab, /\{handoff && !casePage \? <ProfileHandoffAcknowledgement snapshot=\{handoff\} \/> : null\}/u);
  assert.match(tab, /const canWriteApplications = !preview && active && staffHasPermission\(actor, "application\.manage"\);/u);
  assert.match(tab, /const canSelect = canWriteApplications && staffHasPermission\(actor, "catalog\.read"\);/u);
  // Сохранённые запросы без результата: выбор — у кнопки и в окне, подготовка документов — в строке.
  const picker = read("src/components/staff/profile/StaffCatalogPreparationPicker.tsx");
  assert.match(picker, /const \{ intent: retained, blocked \} = useStaffPending\(picker\.scope, "selection"\);/u);
  assert.match(picker, /Повторить сохранённый запрос/u);
  const panel = read("src/components/staff/profile/StaffPreparationPanel.tsx");
  assert.match(panel, /useStaffPending\(scope, "requirements", preparation\.applicationId\)/u);
  assert.match(panel, /const anchorOpen = hash === `#\$\{id\}`;/u);
  assert.match(panel, /className=\{QUEUE_CONFIRM\} onClick=\{\(\) => void initialize\(\)\}/u, "the recovery confirm is dark, not a second red");
  // Строка у кнопки: неподтверждённый выбор и нечитаемое хранилище браузера названы по-разному.
  assert.match(picker, /\{retained \? "Выбор из каталога не подтверждён\." : "Не удалось прочитать сохранённый запрос\."\}/u);
  // Редактор списка документов открывается в строке вуза: его подтверждения — тёмные, не второй красный.
  const editor = read("src/components/staff/profile/StaffRequirementsEditor.tsx");
  assert.doesNotMatch(editor, /\bbtnCls\b/u);
  assert.match(editor, /className=\{QUEUE_CONFIRM\} disabled=\{sending \|\| retained\.blocked\} onClick=\{\(\) => void save\(true\)\}/u);
  assert.match(editor, /<button type="submit" className=\{QUEUE_CONFIRM\} disabled=\{locked \|\| loading\}>/u);
});

test("the packet form is not recreated by «⋯ → Пакет партнёру»: an uncertain prepare keeps its retry", () => {
  const forms = read("src/components/staff/profile/CaseOperationsForms.tsx");
  // Одна тёмная кнопка очереди, без копии.
  assert.doesNotMatch(forms, /const CONFIRM =/u);
  // Пакет, «Сохранить черновик ZIP», «Проверить исходную попытку» и ответ студенту в «Обращениях» (поручение 24.10: не красная).
  assert.equal([...forms.matchAll(/className=\{QUEUE_CONFIRM\}/gu)].length, 4);
  // Без ключа по выбранной заявке: пересоздание формы теряло удержанный запрос (`frozen`) и повтор.
  assert.match(forms, /<PreparePartnerPacketForm caseId=\{caseId\}/u);
  assert.doesNotMatch(forms, /<PreparePartnerPacketForm key=/u);
  // Новая заявка выбирается только свободной формой: не во время запроса, не при неизвестном итоге.
  assert.match(forms, /if \(requested && requested !== adopted && !command\.blocked\) \{/u);
  assert.match(forms, /const payload = frozen\.current \?\? input; frozen\.current = payload;/u);
  // Поведение в браузере с настоящим React — tests/e2e/case-route-static-render.cjs --client.
  const harness = read("tests/e2e/case-route-static-render.cjs");
  assert.match(harness, /an uncertain «Зафиксировать пакет» survives «Пакет партнёру» of another row/u);
});

test("раскрытия из кабинета в «Документах программы» и «Пакетах»: шеврон карточки вместо ▶, только в CRM; правила — за «?»", () => {
  const css = read("src/app/(staff)/staff.css");
  assert.match(css, /\.v3-world\[data-surface="staff"\] \.v3-staff-disclosures summary \{[^}]*list-style: none;/u);
  assert.match(css, /\.v3-world\[data-surface="staff"\] \.v3-staff-disclosures summary::-webkit-details-marker \{\s*display: none;/u);
  assert.match(css, /\.v3-world\[data-surface="staff"\] \.v3-staff-disclosures details\[open\] > summary::after \{\s*transform: rotate\(180deg\);/u);
  // Кабинет не меняется: правило только под staff, компоненты кабинета не тронуты.
  assert.doesNotMatch(css, /^\.v3-world \.v3-staff-disclosures/mu);
  assert.match(read("src/components/staff/profile/StaffPreparationPanel.tsx"), /<section id=\{id\} className="v3-staff-disclosures mt-1 scroll-mt-6"/u);
  assert.match(read("src/components/staff/profile/PartnerPacketsPanel.tsx"), /<div className="v3-staff-disclosures pb-4 pt-1">/u);
  const prep = read("src/components/staff/profile/StaffPreparationPanel.tsx");
  assert.match(prep, /canRead && view\?\.status !== "forbidden" && !editorOpen \? <HelpTip label="Пояснение: документы программы">\{documentStrings\.saveHint\}<\/HelpTip> : null/u);
  // В каждом «Выберите файл» правило — только студенту: сотруднику его показывает «?».
  assert.match(read("src/components/portal/admissionPreparations/ProgramDocumentItem.tsx"),
    /\{audience === "student" \? <p className=\{styles\.note\}>\{sendAfterSave \? strings\.saveHintOneTap : strings\.saveHint\}<\/p> : null\}/u);
  assert.match(css, /@media \(forced-colors: active\) \{\s*\.v3-world\[data-surface="staff"\] \.v3-staff-disclosures summary::after \{\s*forced-color-adjust: none;\s*background-color: CanvasText;/u);
  assert.doesNotMatch(prep, /<p className="text-sm text-fg-3">\{documentStrings\.saveHint\}<\/p>/u);
  assert.match(read("src/components/staff/profile/CaseOperationsForms.tsx"), /<HelpTip label=\{`Пояснение: \$\{words\.zipLimit\}`\}>\{words\.cap\}<\/HelpTip>/u);
});
