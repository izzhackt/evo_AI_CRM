// Э4 (27.09.2026): Student 360 — шапка с дорожкой этапа, факты сбоку. Ленты на «Обзоре» дела больше нет (03.12.2026):
// заметки и события — одна хронология на вкладке «История» (tests/ui-next-card-tabs.test.mjs).
// Синтетические данные: имена, дела и записи выдуманы, записей EVO здесь нет.
// Чистая логика — прямо из модулей; страница — настоящая сборка дела
// (`caseWorkParts` + `Profile`) статическим рендером tests/e2e/case-static-render.cjs
// (один облик staff CRM, Э1.5). Права решает SQL; здесь — подсказки интерфейса и честность вида.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import {
  caseChecklistCounts,
  casePrimaryAction,
} from "../src/components/staff/profile/case-work-view.ts";
import { studentsHandoffPending } from "../src/components/staff/students/students-queue-view.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const render = (...flags) => new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/case-static-render.cjs", import.meta.url)), "--json", ...flags],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)).map((surface) => [surface.name, surface.html]));
const pages = render();

/** Видно без раскрытия: без закрытых `<details>`, `<dialog>`, `[popover]` (верхний слой) и скрытых `hidden` списков («Показать ещё»). */
function shown(html) {
  let out = html;
  for (const [tag, open] of [["details", /<details(?![^>]*\bopen\b)[^>]*>/u], ["dialog", /<dialog(?![^>]*\bopen\b)[^>]*>/u], ["div", /<div[^>]*\bpopover="auto"[^>]*>/u],
    ["ol", /<ol[^>]*\bhidden=""[^>]*>/u]]) {
    for (let match = open.exec(out); match; match = open.exec(out)) {
      let depth = 0;
      const pattern = new RegExp(`<${tag}\\b|</${tag}>`, "gu");
      pattern.lastIndex = match.index;
      let end = out.length;
      for (let token = pattern.exec(out); token; token = pattern.exec(out)) {
        depth += token[0].startsWith("</") ? -1 : 1;
        if (depth === 0) { end = token.index + token[0].length; break; }
      }
      out = out.slice(0, match.index) + out.slice(end);
    }
  }
  return out;
}
/** Сплошной красный — класс `bg-accent` кнопки (не `bg-accent-weak`, не `hover:`). */
const solidRed = (html) => html.match(/(?<![\w:-])bg-accent(?![\w-])/gu)?.length ?? 0;

// --- чистая логика ------------------------------------------------------------

test("one main action by state: «Принять дело» only while this curator's answer is awaited, never in a role preview", () => {
  assert.equal(casePrimaryAction({ handoffPending: true, preview: false }), "accept");
  assert.equal(casePrimaryAction({ handoffPending: true, preview: true }), null);
  assert.equal(casePrimaryAction({ handoffPending: false, preview: false }), null);
});

const REVIEW = (id, name, status, reviewedAt) => ({
  id, name, status, presence: "present", latestReview: { decision: status, reason: null, reviewerMembershipId: "m", reviewerDisplayName: "С", reviewedAt },
});
const DOCS = [
  { kind: "active", title: "Документы", items: [
    REVIEW("d1", "Паспорт", "approved", "2026-09-05T05:00:00.000Z"),
    REVIEW("d2", "Аттестат", "correction_required", "2026-09-20T05:00:00.000Z"),
    { id: "d3", name: "Фото", status: "submitted", presence: "present", latestReview: null },
    { id: "d4", name: "Справка", status: "required", presence: "absent" },
  ] },
  { kind: "removed", title: "Удалённые", items: [{ id: "d5", name: "Старое", removedAt: "2026-09-21T05:00:00.000Z" }] },
];

test("the checklist numbers are the read items: removed ones are not counted", () => {
  assert.deepEqual(caseChecklistCounts(DOCS), { total: 4, submitted: 1, correctionRequired: 1, rejected: 0, approved: 1, missing: 1 });
});

// --- чтения ------------------------------------------------------------------

test("the case work reads no journal any more: the History tab reads it, the overview reads the handoff context as before", () => {
  const source = read("src/lib/v3/case-work-source.ts");
  assert.doesNotMatch(source, /\.rpc\(/u, "no direct RPC in the case work source");
  const profile = read("src/lib/v3/profile-source.ts");
  assert.match(profile, /getPlatformStudentCaseHandoffContext\(actor, studentCaseId\),/u, "the handoff context is read as before");
  assert.match(profile, /handedOffBy: data\.handoff \? \{ name: data\.handoff\.actorDisplayName, at: data\.handoff\.handedOffAt \} : null,/u);
});

// --- страница ------------------------------------------------------------------

test("awaiting acceptance: the one solid red is «Принять дело» at the name; its panel is the same answer form, confirmed in dark", () => {
  const html = pages.get("curator-accept");
  assert.equal(solidRed(shown(html)), 1, "one solid red");
  assert.match(html, /data-testid="v3-case-actions"><button type="button" aria-haspopup="dialog" class="[^"]*bg-accent[^"]*" data-testid="v3-case-primary">Принять дело<\/button>/u);
  const drawer = html.slice(html.indexOf("<dialog"), html.indexOf("</dialog>"));
  assert.match(drawer, /data-testid="v3-case-accept-drawer"/u);
  assert.equal(solidRed(drawer), 0, "the panel has no second red");
  for (const field of ["student_case_id", "assignment_event_id", "expected_acknowledgement_id", "request_id", "decision", "agreed_contact_date"]) {
    assert.match(drawer, new RegExp(`name="${field}"`, "u"), field);
  }
  assert.match(drawer, /<input type="hidden" name="decision" value="accepted"\/>/u);
  assert.match(text(drawer), /Принять дело Нужно уточнить Отклонить .*Подтвердить приём Отмена/u);
  assert.equal((drawer.match(/aria-pressed="true"/gu) ?? []).length, 1, "one decision selected");
  assert.match(drawer, /class="v3-raised [^"]*bg-fg [^"]*"[^>]*>Подтвердить приём<\/button>/u, "confirm is the dark neutral button");
  // Панель — модальный <dialog>: фон недоступен, Esc закрывает, фокус возвращается на кнопку.
  const drawerSource = read("src/components/staff/profile/CaseAcceptDrawer.tsx");
  assert.match(drawerSource, /dialog\.showModal\(\);/u);
  assert.match(drawerSource, /dialog\.addEventListener\("close", onClose\);/u);
  assert.match(drawerSource, /if \(triggerRef\.current\?\.isConnected\) triggerRef\.current\.focus\(\);/u);
  assert.match(drawerSource, /document\.getElementById\("case-tasks-title"\)/u, "focus does not fall to the page when the button goes away");
  // Та же форма и то же действие, что у карточки «Приём дела» и «Быстрого просмотра».
  const form = read("src/components/staff/profile/ProfileSalesTransition.tsx");
  assert.match(form, /const \[state, action, pending\] = useActionState<HandoffResponseActionState, FormData>\(\n\s+async \(previous, formData\) => \{\n\s+const next = await respondToHandoffAction\(previous, formData\);/u);
});

test("otherwise no red action: active, closed, needs a curator, Admin, preview — «сегодня» is the one other solid red", () => {
  for (const name of ["curator", "closed", "closed-outcome", "needs-curator", "admin", "admin-declined", "unread", "preview-awaiting", "fresh"]) {
    assert.equal(solidRed(shown(pages.get(name))), 0, name);
    assert.doesNotMatch(pages.get(name), /data-testid="v3-case-primary"/u, name);
  }
  // Что видит пользователь (review 27.09): у задачи со сроком «сегодня» слово срока —
  // маленькая сплошная красная заливка (DueWord, правило плана: красный — главное действие и «сегодня»).
  // Это не действие и оно есть только в строках «Задач».
  const active = pages.get("curator");
  const tasksPart = active.slice(active.indexOf('data-testid="v3-case-tasks-part"'), active.indexOf('data-testid="v3-case-facts"'));
  const today = (html) => html.match(/class="v3-due t-caption" data-due="today"/gu)?.length ?? 0;
  assert.ok(today(tasksPart) > 0, "the task due today shows «сегодня»");
  assert.equal(today(active), today(tasksPart), "no «сегодня» fill outside the task rows");
  assert.match(read("src/components/staff/blocks/DueWord.tsx"), /«сегодня» — маленькая красная заливка с белым текстом \(правило плана:\n \* сплошной красный — главное действие и «сегодня»\)/u);
  assert.match(read("docs/design/crm-ui-reference.md"), /единственная другая сплошная\s+красная заливка — слово срока «сегодня»/u, "the docs name the exception");
});

test("no capability is lost: every action of the case overview is still on the page", () => {
  const curator = pages.get("curator");
  // Шаг: тот же редактор #1059 в окне у «Изменить».
  assert.match(curator, /data-testid="v3-case-next-step"[\s\S]*?>Изменить<\/button>/u);
  assert.match(curator, /data-testid="v3-next-step-editor"/u);
  // Задачи: строки «Задач» с выполнением на месте; новая задача — тот же диалог Э7 с делом.
  assert.match(curator, /aria-label="Завершить с результатом: Проверить перевод аттестата у нотариуса"/u);
  assert.match(curator, /data-testid="v3-case-task"[^>]*>[\s\S]*?Задача по делу/u);
  assert.match(read("src/components/staff/profile/CaseWorkParts.tsx"), /<TaskComposerDialog\n\s+participants=\{\[\]\} actorMembershipId=\{actor\.membershipId\} actor=\{actor\} day=\{work\.today\}\n\s+staffAllowed=\{false\} caseAllowed\n\s+initialCase=\{\{ id: caseId, name: profile\.person \}\}/u);
  // Заметка: на «Обзоре» дела ни ленты, ни поля заметки (03.12.2026) — они на вкладке «История».
  assert.doesNotMatch(curator, /data-testid="v3-lead-note-composer"|data-testid="v3-case-feed|id="case-feed"/u);
  assert.doesNotMatch(text(curator), /Лента/u);
  // «⋯»: «Завершить дело…» (246); «Доступ к порталу» в нём больше нет (03.12.2026): кабинет — карточка на «Обзоре».
  assert.match(text(curator), /Завершить дело…/u);
  assert.match(text(pages.get("admin")), /^Написать Задача по делу /u);
  assert.doesNotMatch(text(pages.get("admin")), /Доступ к порталу/u);
  // «Написать» и переписка, документы, заявки, договор — ссылки на свои вкладки.
  const admin = pages.get("admin");
  for (const href of ["/messages?case=cccccccc-2222-4222-8222-000000000001", "tab=documents", "tab=route", "tab=money"]) {
    assert.ok(admin.includes(href), href);
  }
  // Ответ на передачу можно изменить; назначение куратора и «Назначить замещение» (нагрузка кураторов по этому делу) — у того, кто назначает.
  assert.match(text(curator), /Изменить ответ/u);
  assert.match(text(pages.get("needs-curator")), /Назначить куратора/u);
  assert.match(text(pages.get("needs-curator")), /Куратор нужен куратор/u);
  assert.match(text(admin), /Назначить замещение/u);
  // «Данных продажи» на «Обзоре» дела нет (03.12.2026); закрытое дело — «Вернуть в работу».
  assert.doesNotMatch(admin, /id="sales-data"|id="sale-conditions"|Данные продажи/u);
  assert.match(text(pages.get("closed-outcome")), /Вернуть в работу/u);
  // Другие вкладки не меняются: адреса проверки выпуска и их testid — прежние.
  const profile = read("src/components/staff/profile/Profile.tsx");
  assert.match(profile, /\{current === "route" \? universityProgramsTab : null\}/u);
  assert.match(read("src/components/staff/profile/UniversityProgramsTab.tsx"), /data-testid="v3-universities-programs"/u);
  // Э8.3: раздел договора — панели «⋯» листа «Договор и оплата»; testid проверки выпуска — на самом листе (он всегда виден).
  assert.match(read("src/components/staff/profile/CaseMoney.tsx"), /data-testid=\{contractCaseId \? "v3-profile-contract-workspace" : undefined\}/u);
});

test("a role preview writes nothing: no answer, no task, no note — the stage and the facts stay", () => {
  const preview = pages.get("preview-awaiting");
  assert.doesNotMatch(preview, /v3-case-primary|v3-case-accept-drawer|data-testid="v3-case-task"|name="request_id" value="12121212-5555-4555-8555-000000000014"/u);
  assert.doesNotMatch(preview, />Изменить<\/button>/u);
  assert.match(text(preview), /Этап .*?Сбор документов Поступление Что дальше Собрать апостиль на аттестат/u);
  assert.match(text(preview), /Сведения Направление Китай/u);
});

test("the header: the stage track with the board's stage word; work comes before the facts, no feed after them", () => {
  const plain = pages.get("curator");
  assert.match(plain, /<div class="v3-track" data-track="admissions">/u);
  // Дело Китая: слово шага — с доски Китая (`cn.json`).
  assert.match(plain, /<span class="t-body-compact text-fg">Сбор документов<\/span>/u, "the stage word stays under the track");
  // От 1280 px: работа слева, «Сведения» справа за линией.
  assert.match(plain, /xl:grid-cols-\[minmax\(0,1fr\)_22rem\] xl:grid-rows-\[auto_1fr\]/u);
  const order = ["v3-case-tasks-part", "v3-case-facts"].map((id) => plain.indexOf(`data-testid="${id}"`));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "work, then facts, in reading order");
  assert.ok(order.every((index) => index > 0));
  // Ленты на «Обзоре» дела нет: ни заголовка, ни строк, ни панели «Показать ещё» (хронология — вкладка «История»).
  assert.doesNotMatch(plain, /data-feed=|v3-case-feed|id="case-feed/u);
  assert.doesNotMatch(text(plain), /Лента/u);
});

test("«Показать ещё» keeps the keyboard in place: tasks move focus to the first revealed row", () => {
  const tasks = read("src/components/staff/profile/CaseTaskList.tsx");
  assert.match(tasks, /onClick=\{\(\) => \{ revealFrom\.current = shown\.length; setAll\(true\); \}\}/u);
  assert.match(tasks, /row\?\.querySelector<HTMLElement>\("\[data-queue-open\]"\)\?\.focus\(\);/u);
  // Браузер с настоящим React проверяет то же с клавиатуры (Enter) и видимую рамку фокуса.
  const harness = read("tests/e2e/case-static-render.cjs");
  assert.match(harness, /tasks «Показать ещё» moves focus to the first revealed task/u);
});

test("landmarks are named apart: the header region and the facts column", () => {
  const html = pages.get("curator");
  assert.match(html, /<section id="case-header" class="[^"]*" data-testid="v3-case-header" aria-label="Этап и следующий шаг">/u);
  assert.match(html, /<aside id="case-facts" aria-labelledby="case-facts-title"[^>]*>[\s\S]*?<h2 id="case-facts-title" class="t-section text-fg">Сведения<\/h2>/u);
  assert.doesNotMatch(html, /aria-label="Сведения дела"/u);
});

test("the accept panel decides with context: who handed off and when, direction, step, the current answer — nothing new read", () => {
  const html = pages.get("curator-accept");
  const drawer = html.slice(html.indexOf("<dialog"), html.indexOf("</dialog>"));
  const context = drawer.indexOf('data-testid="v3-case-accept-context"');
  assert.ok(context > 0 && context < drawer.indexOf('aria-label="Решение"'), "context above the choices");
  assert.match(text(drawer), /Передал Эрмек Токтосунов · 30\.08 12:00 Направление Китай Что дальше Собрать апостиль на аттестат Текущий ответ Ожидает ответа куратора/u);
  // Продажу куратору не читают — её в панели нет; ответ не повторяется ниже выбора.
  assert.doesNotMatch(text(drawer), /Продажа/u);
  assert.equal((text(drawer).match(/Ожидает ответа куратора/gu) ?? []).length, 1);
  const parts = read("src/components/staff/profile/CaseWorkParts.tsx");
  assert.match(parts, /handedOffBy: draft\.handedOffBy \? \{ \.\.\.draft\.handedOffBy, label: caseMomentLabel\(draft\.handedOffBy\.at, work\.today\) \} : null,/u);
  assert.match(parts, /sale: salesVisible && sales \? \{ manager: sales\.lead\.currentOwnerDisplayName, nextAction: sales\.lead\.nextActionText \} : null,/u);
});

test("«Нужно уточнить» keeps the panel open; «Отклонить» ends the assignment and the panel goes with it", () => {
  // Review 27.09 (голова 5e0d0e95): после «Нужно уточнить» дело в работе у того же куратора и ждёт приёма —
  // панель остаётся открытой, иначе «Ответ сохранён.» оставался в закрытом окне.
  // Review 27.09 (голова 82d023c9): «Отклонить» снимает назначение (182/249): чтение 130 после отказа не
  // отдаёт ни назначения, ни ответа, и ответить нельзя — главного действия и панели больше нет. Любой
  // записанный ответ отмечается, чтобы фокус с исчезнувшей кнопки ушёл на «Задачи», а не на страницу.
  // Само поведение проверяет `case-static-render.cjs --drawer` в браузере (уточнение и приём; отказ).
  const afterDecline = { assignmentEventId: null, canRespond: false, current: null };
  assert.equal(studentsHandoffPending(afterDecline), false);
  assert.equal(casePrimaryAction({ handoffPending: studentsHandoffPending(afterDecline), preview: false }), null);
  const drawerSource = read("src/components/staff/profile/CaseAcceptDrawer.tsx");
  assert.match(drawerSource, /onSaved=\{\(decision\) => \{\n(?:\s+\/\/[^\n]*\n)*\s+answered\.current = true;\n\s+if \(decision === "accepted"\) close\(\);\n\s+\}\}/u,
    "every saved answer is marked; only acceptance closes the panel");
  assert.doesNotMatch(drawerSource, /if \(decision !== "accepted"\) return;/u);
  assert.match(drawerSource, /useEffect\(\(\) => \(\) => \{\n\s+if \(!answered\.current\) return;[\s\S]{0,200}document\.getElementById\("case-tasks-title"\)/u,
    "a vanished button hands focus to «Задачи»");
  const form = read("src/components/staff/profile/ProfileSalesTransition.tsx");
  assert.match(form, /if \(!inDrawer \|\| !saved\) return;[\s\S]{0,200}querySelector<HTMLElement>\('\[aria-pressed="true"\]'\)\?\.focus\(\);/u,
    "after the save focus goes back to the chosen decision, not the page");
  const html = pages.get("curator-clarified");
  // Дело всё ещё ждёт приёма: одна красная кнопка — «Принять дело».
  assert.equal(solidRed(shown(html)), 1, "one solid red");
  assert.match(html, /data-testid="v3-case-primary">Принять дело<\/button>/u);
  const drawer = html.slice(html.indexOf("<dialog"), html.indexOf("</dialog>"));
  assert.match(text(drawer), /Текущий ответ Нужно уточнение от продаж Уточните, оплачен ли перевод аттестата\./u, "the panel's current answer");
  // Ответ виден и без панели — в «Сведениях»; изменить его — в панели, второй формы на странице нет.
  const page = shown(html);
  const facts = page.slice(page.indexOf('data-testid="v3-case-facts"'));
  assert.match(text(facts), /Приём дела Нужно уточнение от продаж Уточните, оплачен ли перевод аттестата\./u, "the answer in «Сведения»");
  assert.doesNotMatch(text(html), /Изменить ответ/u);
  assert.equal((html.match(/name="assignment_event_id"/gu) ?? []).length, 1, "one answer form");
  // Ждёт ответа и ответа ещё нет — «Приёма дела» в «Сведениях» нет: главное действие у заголовка.
  assert.doesNotMatch(text(shown(pages.get("curator-accept"))), /Приём дела/u);
});

test("the case overview has no feed and no note composer, whatever was read; notes are written on «История»", () => {
  for (const name of ["curator", "admin", "unread", "fresh", "preview-awaiting", "closed-outcome", "assign-only"]) {
    const html = pages.get(name);
    assert.ok(html, name);
    assert.doesNotMatch(text(html), /Лента|Добавить заметку|События журнала дела/u, name);
    assert.doesNotMatch(html, /data-testid="v3-lead-note-composer"|data-testid="v3-case-feed|data-feed=/u, name);
  }
  // Новое дело без записей: «Обзор» остаётся рабочим — задачи и сведения, без пустой ленты.
  assert.match(text(pages.get("fresh")), /Задачи Открытых задач нет\. Сведения /u);
});

test("no invented progress: the documents bar is the read checklist, and there is no bar without it", () => {
  const counts = caseChecklistCounts([{ kind: "active", title: "Документы", items: Array.from({ length: 12 }, (_, index) => ({
    status: index < 7 ? "approved" : index < 9 ? "submitted" : index < 10 ? "correction_required" : "required",
  })) }]);
  const bar = pages.get("curator").match(/data-progress="(\d+)\/(\d+)"/u);
  assert.ok(bar, "the bar is drawn from the read counts");
  assert.deepEqual([Number(bar[1]), Number(bar[2])], [counts.approved, counts.total]);
  assert.match(text(pages.get("curator")), /Документы 7 из 12 принято 2 на проверке 1 исправить 2 не загружено Открыть документы Заявки/u);
  // Нет права на документы — ни полосы, ни числа.
  assert.doesNotMatch(pages.get("unread"), /v3-progress|из \d+ принято/u);
  // Оплата — только тому, кому её отдаёт чтение; «Передал» — только у дела из продаж.
  assert.doesNotMatch(text(pages.get("curator")), /Оплата /u);
  assert.match(text(pages.get("admin")), /Оплата 40% оплачено · остаток 900 USD/u);
  assert.doesNotMatch(text(pages.get("unread")), /Передал/u);
});

// QA №3: постоянной смены куратора в базе нет — это замещение, и панель так и называется.
test("the curator panel in the case card names what it really does: a substitution, or the return of one", () => {
  const require = createRequire(import.meta.url);
  const React = require("react");
  const compiled = { exports: {} };
  const code = ts.transpileModule(read("src/components/staff/profile/CuratorChangeSheet.tsx"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const stubs = {
    "next/link": { __esModule: true, default: (props) => React.createElement("a", props) },
    "next/navigation": { useRouter: () => ({ replace() {} }) },
    "@/components/kit/DetailSheet": { DetailSheet: ({ title, open, children }) => (open ? React.createElement("section", null, React.createElement("h2", null, title), children) : null) },
    "../panel/sheet-escape": { sheetEscape() {} },
    "./CuratorCoverageForm": { CuratorCoverageForm: (props) => { formProps.push(props); return null; } },
    "./students-coverage-view": { coverageHref: (id) => `/profile?view=curators&coverage_curator=${id}` },
  };
  const formProps = [];
  new Function("require", "module", "exports", code)((id) => (id in stubs ? stubs[id] : require(id)), compiled, compiled.exports);
  const panel = (coverage) => text(require("react-dom/server").renderToStaticMarkup(React.createElement(compiled.exports.CuratorChangeSheet, {
    coverage, requestId: "99999999-9999-4999-8999-999999999999", today: "2027-01-01", nowIso: "2027-01-01T05:00:00Z", closeHref: "/profile",
  })));
  const ready = (active) => ({ kind: "ready", curatorId: "c1", workspace: { curators: [], preview: { owner_id: "c1", coverage: active } } });
  assert.match(panel(ready(null)), /^Назначить замещение /u);
  // Форма получает прочитанное замещение, часы сервера и адрес карточки, куда вернуться после сохранения и по «Отмене».
  assert.deepEqual({ ...formProps.at(-1), onPendingChange: typeof formProps.at(-1).onPendingChange }, {
    preview: ready(null).workspace.preview, curators: [], requestId: "99999999-9999-4999-8999-999999999999", today: "2027-01-01",
    nowIso: "2027-01-01T05:00:00Z", returnHref: "/profile", onPendingChange: "function",
  });
  assert.match(panel(ready({ id: "v1" })), /^Замещение куратора /u);
  // Чтения нет: панель называется так же и говорит, что замещение сейчас недоступно.
  assert.match(panel({ kind: "unavailable", curatorId: "c1" }), /^Назначить замещение Данные для замещения сейчас недоступны/u);
});
