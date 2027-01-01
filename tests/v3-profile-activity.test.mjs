import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { journalEvent } from "../src/lib/v3/wording.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/132_platform_case_activity_timeline.sql");
const source = read("src/lib/v3/profile-activity-parse.ts");
const page = read("src/app/(staff)/profile/page.tsx");

// Source contracts supplement, never replace, actual DB/Auth/browser acceptance.
test("every action emitted by the real activity projection has user-facing wording", () => {
  const actions = new Set([...migration.matchAll(/'((?:case|lead|task|application|visa|document|finance|communication)\.[a-z_.]+)'/gu)]
    .map((match) => match[1])
    .filter((action) => action !== "finance.read.summary"));
  assert.ok(actions.size > 20);
  for (const action of actions) assert.ok(journalEvent(action), `Missing wording for ${action}`);
});

test("activity replaces the unused projection and exposes an invoker-only exact-case stream", () => {
  assert.match(migration, /DROP FUNCTION platform\.staff_student_case_activity\(UUID, INTEGER\)/u);
  assert.match(migration, /u7_require_case_workspace_actor\(p_student_case_id\)/u);
  assert.match(migration, /auth\.role\(\) IS DISTINCT FROM 'authenticated'/u);
  assert.match(migration, /LANGUAGE SQL STABLE SECURITY INVOKER SET search_path = ''/u);
  assert.match(migration, /FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin/u);
});

test("activity pages one ordered stream and suppresses duplicate recorded-message audit", () => {
  assert.match(migration, /\(event\.created_at, event\.id\) < \(p_before_at, p_before_id\)/u);
  assert.match(migration, /ORDER BY created_at DESC, id DESC LIMIT p_limit \+ 1/u);
  assert.match(migration, /NOT EXISTS \(SELECT 1 FROM platform\.audit_events/u);
  assert.match(migration, /platform_can_read_communication_full/u);
  assert.match(migration, /finance\.read\.summary/u);
});

test("the history page refuses a duplicate event or another case's answer, and links a task to its own row", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const org = "132e0000-0000-4000-8000-000000000001";
  const caseId = "132e0000-0000-4000-8000-000000004001";
  const task = { id: "132e0000-0000-4000-8000-000000009801", action: "task.create", target_kind: "task",
    target_id: "132e0000-0000-4000-8000-000000007001", occurred_at: "2026-10-01T10:00:00+00:00", changed_fields: [] };
  const page = (events, extra = {}) => ({ organization_id: org, student_case_id: caseId, events, next_cursor: null, ...extra });
  const [row] = parseProfileActivityPage(page([task]), org, caseId).events;
  assert.equal(row.href, `/tasks?case=${caseId}&task=${task.target_id}&kind=case`);
  assert.throws(() => parseProfileActivityPage(page([task, task]), org, caseId), /История дела сейчас недоступна/u, "повтор события");
  assert.throws(() => parseProfileActivityPage(page([task], { student_case_id: task.target_id }), org, caseId), /История дела сейчас недоступна/u, "чужое дело");
  assert.throws(() => parseProfileActivityPage(page([task], { organization_id: caseId }), org, caseId), /История дела сейчас недоступна/u, "чужая организация");
});

test("history cursor is explicit and never escalates Sales into full-case reads", () => {
  assert.match(page, /invalidActivityCursor/u);
  assert.match(page, /actor\.presentationRole === "sales"/u);
  assert.match(read("src/lib/v3/profile-source.ts"), /staffPresentationCan\(actor, "admissions\.read"\)/u);
  assert.match(page, /singleSearchParam\(params\.tab\) === "history" \? \{ cursor: activityCursor \}/u);
});

// Смена направления дела в «Истории» (миграция «аудит направления», номер 302).
// Исходные проверки дополняют, но не заменяют настоящую проверку БД и браузера.
const directionMigration = read("supabase/migrations/302_platform_case_direction_audit.sql");

test("the history stream gains the direction event and its one field, and nothing else changes", () => {
  // Список действий: самопроверяемая замена куска (приём 241), ровно одно действие.
  assert.match(directionMigration, /\$old\$'case\.next\.action\.change'\]::TEXT\[\]\)\$old\$/u);
  assert.match(directionMigration, /\$new\$'case\.next\.action\.change','case\.direction\.set'\]::TEXT\[\]\)\$new\$/u);
  // Поле только у этого действия; остальные события остаются как были (выгрузка базы знаний не меняется).
  assert.match(directionMigration, /\) \|\| CASE WHEN action = 'case\.direction\.set' THEN jsonb_build_object\('direction_change',/u);
  assert.match(directionMigration, /ELSE '\{\}'::JSONB END\s+ORDER BY created_at DESC, id DESC\) FILTER \(WHERE ordinal <= p_limit\)/u);
  // Значения берутся из записи события этой организации и проходят общий помощник (только пять кодов).
  assert.match(directionMigration, /direction_event\.organization_id = actor\.organization_id AND direction_event\.id = numbered\.id/u);
  assert.match(directionMigration, /platform_private\.case_direction_change\(direction_event\.before_state, direction_event\.after_state\)/u);
  // Любой кусок, найденный не ровно один раз, откатывает миграцию.
  assert.match(directionMigration, /staff_student_case_activity_source_anchor_drift/u);
  assert.match(directionMigration, /a302_activity_anchor_drift/u);
  // Сама функция потока по-прежнему не меняет подпись и права (CREATE OR REPLACE по её же телу).
  assert.doesNotMatch(directionMigration, /DROP FUNCTION|GRANT |CREATE FUNCTION private\.staff_student_case_activity/u);
});

test("the history reads the direction change as codes only, requires it on its event alone, and words come from wording.ts", () => {
  assert.match(source, /parseCaseDirectionChange\(row\[DIRECTION_KEY\]\)/u);
  assert.match(source, /carriesDirection !== \(row\.action === DIRECTION_ACTION\)\) return fail\(\)/u);
  assert.match(source, /\.\.\.\(directionChange \? \{ directionChange \} : \{\}\)/u);
  // Ни один экран не переводит направление по месту: слова даёт journalEventText.
  for (const file of [
    "src/components/staff/profile/tabs.tsx",
    "src/components/staff/profile/case-history-view.ts",
    "src/components/staff/knowledge/KnowledgeDossiers.tsx",
    "src/lib/v3/settings-next-journal.ts",
  ]) {
    const text = read(file);
    assert.match(text, /journalEventText\(/u, file);
    assert.doesNotMatch(text, /Направление: |DIRECTION_LABELS/u, file);
  }
  assert.match(read("src/components/staff/profile/tabs.tsx"), /journalEventText\(entry\.transition, entry\.directionChange(?:, entry\.paymentDetail)?\)/u);
  assert.match(read("src/components/staff/profile/case-history-view.ts"), /journalEventText\(event\.transition, event\.directionChange(?:, event\.paymentDetail(?:, event\.documentDetail)?)?\)/u);
  assert.match(read("src/lib/v3/settings-next-journal.ts"), /journalEventText\(entry\.transition, entry\.directionChange\)/u);
});

test("the direction event in the history has wording, so the stream does not refuse the page", () => {
  assert.equal(journalEvent("case.direction.set"), "Направление дела изменено");
});

// Сумма и название записанного платежа в «Истории» (миграция 376, 25.11.2026).
// Исходные проверки дополняют, но не заменяют настоящую проверку БД и браузера.
const paymentMigration = read("supabase/migrations/376_platform_case_history_payment_detail.sql");

test("376: only the recorded payment gains `payment_detail`, read from its own payment and obligation, behind the same finance gate", async () => {
  assert.match(paymentMigration, /\|\| CASE WHEN action = 'finance\.payment\.record' AND kind = 'money' THEN jsonb_build_object\('payment_detail',/u);
  assert.match(paymentMigration, /FROM platform\.payment_events AS payment\s+LEFT JOIN platform\.payment_obligations AS obligation/u);
  assert.match(paymentMigration, /payment\.organization_id = actor\.organization_id AND payment\.id = numbered\.target_id\s+AND payment\.student_case_id = p_student_case_id/u);
  assert.match(paymentMigration, /char_length\(obligation\.label\) <= 500 AND obligation\.label !~ '\[\[:cntrl:\]\]'/u, "название — с той же проверкой текста, что в блоке «Оплата»");
  assert.match(paymentMigration, /a376_activity_anchor_drift/u);
  assert.doesNotMatch(paymentMigration, /DROP FUNCTION|GRANT |REVOKE |CREATE FUNCTION private\.staff_student_case_activity|before_state|after_state/u);
  // Строка `money` у этого действия и так видна только с finance.read.summary (310): новых прав нет.
  const gate = read("supabase/migrations/310_platform_permission_once.sql");
  assert.match(gate, /finance_summary_ok := private\.platform_has_permission\(actor\.organization_id, 'finance\.read\.summary'\)/u);
  assert.match(gate, /AND finance_summary_ok/u);

  assert.match(source, /\.\.\.\(paymentDetail \? \{ paymentDetail \} : \{\}\)/u);
  const { parseCasePaymentDetail, casePaymentLine } = await import("../src/lib/platform-case-payment-detail.ts");
  const { journalEventText } = await import("../src/lib/v3/wording.ts");
  const second = parseCasePaymentDetail({ amount_minor: 50000, currency: "USD", kind: "payment", label: "Второй платёж" });
  assert.equal(casePaymentLine(second), "Записана оплата 500 USD · Второй платёж");
  assert.equal(journalEventText("finance.payment.record", undefined, second), "Записана оплата 500 USD · Второй платёж");
  assert.equal(casePaymentLine(parseCasePaymentDetail({ amount_minor: 12050, currency: "USD", kind: "refund", label: null })), "Записан возврат 120,50 USD");
  // Разряды — неразрывным пробелом, как в остальных суммах денег (Intl ru-RU).
  assert.equal(casePaymentLine(parseCasePaymentDetail({ amount_minor: 350000, currency: "USD", kind: "payment", label: "" })), "Записана оплата 3\u00a0500 USD");
  for (const bad of [null, [], { amount_minor: -1, currency: "USD", kind: "payment" }, { amount_minor: 1, currency: "usd", kind: "payment" }, { amount_minor: 1, currency: "USD", kind: "other" }]) {
    assert.equal(parseCasePaymentDetail(bad), null, JSON.stringify(bad));
  }
  assert.equal(journalEventText("finance.payment.record"), "Платёж записан", "без поля (до 376) — прежние слова");
  assert.equal(journalEventText("finance.obligation.create", undefined, second), journalEvent("finance.obligation.create"), "сумма — только у записанного платежа");
  for (const file of ["src/components/staff/profile/tabs.tsx", "src/components/staff/profile/case-history-view.ts", "src/components/staff/profile/next/tabs/HistoryNext.tsx", "src/components/staff/knowledge/KnowledgeDossiers.tsx"]) {
    assert.match(read(file), /journalEventText\(\w+\.transition, \w+\.directionChange, \w+\.paymentDetail(?:, \w+\.documentDetail)?\)/u, file);
  }
  // Название может быть длиной до 500 знаков: оба вида строки «Истории» переносят длинное слово, а не вылезают из карточки.
  assert.equal((read("src/components/staff/profile/next/tabs/HistoryNext.tsx").match(/\bbreak-words\b/gu) ?? []).length, 2);
});

test("505: a deleted and a returned payment row carry the amount into the history and say what was done", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const { journalEventText } = await import("../src/lib/v3/wording.ts");
  const org = "132e0000-0000-4000-8000-000000000001";
  const caseId = "132e0000-0000-4000-8000-000000004001";
  const event = (action, kind, extra = {}) => ({ id: "132e0000-0000-4000-8000-000000009901", action, target_kind: "money",
    target_id: "132e0000-0000-4000-8000-000000007001", occurred_at: "2026-10-01T10:00:00+00:00", changed_fields: [],
    payment_detail: { amount_minor: "50000", currency: "USD", kind, label: "Транш 1" }, ...extra });
  const read = (row) => parseProfileActivityPage({ organization_id: org, student_case_id: caseId, events: [row], next_cursor: null }, org, caseId).events[0];
  const words = (action, kind) => {
    const row = read(event(action, kind));
    return journalEventText(row.transition, undefined, row.paymentDetail);
  };
  assert.equal(words("case.payment.row.delete", "payment"), "Удалена оплата 500 USD · Транш 1");
  assert.equal(words("case.payment.row.delete", "remainder"), "Удалён остаток 500 USD · Транш 1");
  assert.equal(words("case.payment.row.restore", "unpaid_plan"), "Возвращён платёж в график 500 USD · Транш 1");
  assert.equal(words("case.payment.row.restore", "refund"), "Возвращена запись о возврате 500 USD · Транш 1");
  assert.throws(() => read(event("task.create", "payment", { target_kind: "task" })), /История дела сейчас недоступна/u, "сумма только у денежных событий");
});

// Решение владельца 27.11.2026: выгрузка в базу знаний остаётся ровно такой, какой была до 376 (без суммы и названия платежей).
// Проверено на настоящей БД (цепочка 1..375 + 376: текст выгрузки побайтно тот же, с 376 и без); здесь — контракт текста миграции.
test("376: the knowledge-base export keeps its text — the same migration strips `payment_detail` from every event of the «История дела» page", () => {
  const exportDefinition = read("supabase/migrations/203_platform_knowledge_canonical_exports.sql");
  // Страница строится из событий «Истории» как есть, и вызов, который заменяет 376, в теле ровно один.
  assert.match(exportDefinition, /page:=platform\.staff_student_case_activity\(c\.id,100,/u);
  assert.equal(exportDefinition.match(/jsonb_pretty\(page->'events'\)/gu)?.length, 1);
  assert.match(paymentMigration, /DO \$a376_export\$/u);
  assert.match(paymentMigration, /to_regprocedure\('platform_private\.kb_canonical_snapshots\(uuid,jsonb\)'\)/u);
  assert.match(paymentMigration, /jsonb_pretty\(\(SELECT coalesce\(jsonb_agg\(history_event - 'payment_detail' ORDER BY history_ordinal\), '\[\]'::JSONB\)\s+FROM jsonb_array_elements\(page->'events'\) WITH ORDINALITY AS history\(history_event, history_ordinal\)\)\)/u);
  assert.match(paymentMigration, /RAISE EXCEPTION 'a376_export_missing'/u);
  assert.match(paymentMigration, /RAISE EXCEPTION 'a376_export_anchor_drift'/u);
  assert.match(paymentMigration, /position\(\$chk\$jsonb_pretty\(page->'events'\)\$chk\$ IN body\) <> 0/u, "старого вызова в новом теле не остаётся");
  // Шаг выгрузки стоит раньше шага «Истории»: ни в какой момент выгрузка не видит нового поля.
  assert.ok(paymentMigration.indexOf("DO $a376_export$") !== -1 && paymentMigration.indexOf("DO $a376_export$") < paymentMigration.indexOf("DO $a376_activity$"));
  // Функцию выгрузки создаёт только 203: пересоздание в другой миграции разошлось бы с якорем 376 и потеряло срез.
  const migrationsDirectory = new URL("../supabase/migrations/", import.meta.url);
  const redefining = readdirSync(migrationsDirectory).filter((name) => name.endsWith(".sql")
    && /CREATE (?:OR REPLACE )?FUNCTION platform_private\.kb_canonical_snapshots\b/iu.test(readFileSync(new URL(name, migrationsDirectory), "utf8")));
  assert.deepEqual(redefining, ["203_platform_knowledge_canonical_exports.sql"]);
});

// «История» называет автора и документ (миграция 388, 03.12.2026). Разбор настоящего ответа той же формы, что отдаёт
// база (набор supabase/tests/platform_case_history_author_documents.sql проверяет сам ответ на настоящей цепочке).
const ORG = "388e0000-0000-4000-8000-000000000001";
const CASE = "388e0000-0000-4000-8000-000000004001";
const id = (n) => `388e0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const docEvent = (n, action, extra = {}) => ({ id: id(9800 + n), action, target_kind: "documents", target_id: id(821), occurred_at: null, changed_fields: [], ...extra });
const answer = (events) => ({ organization_id: ORG, student_case_id: CASE, events, next_cursor: null });

test("388: a document event of the documents reader carries time, title, decision and author, and the row says them", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const { journalEventText, caseEventAuthorWord } = await import("../src/lib/v3/wording.ts");
  const page = parseProfileActivityPage(answer([
    docEvent(5, "document.version.review", {
      author: { kind: "staff", name: "Айжан Т." },
      document_detail: { at: "2026-10-03T10:00:00+00:00", title: "Загранпаспорт", decision: "approved" },
    }),
    docEvent(4, "document.validation.attest", {
      author: { kind: "staff", name: "Бакыт А." },
      document_detail: { at: "2026-10-03T09:00:00+00:00", title: "Загранпаспорт", decision: null },
    }),
    docEvent(6, "document.version.review", {
      author: { kind: "student", name: null },
      document_detail: { at: "2026-10-04T10:00:00+00:00", title: "Аттестат", decision: "correction_required" },
    }),
    { id: id(9802), action: "case.curator.set", target_kind: "overview", target_id: CASE, occurred_at: "2026-10-01T10:00:00+00:00",
      changed_fields: [], author: { kind: "staff", name: "Админ EVO" } },
    { id: id(9808), action: "case.lifecycle.change", target_kind: "overview", target_id: CASE, occurred_at: "2026-10-06T10:00:00+00:00",
      changed_fields: [], author: null },
  ]), ORG, CASE);
  const [review, attest, student, curator, unknown] = page.events;
  assert.deepEqual(review.documentDetail, { at: "2026-10-03T10:00:00+00:00", title: "Загранпаспорт", decision: "approved" });
  assert.equal(journalEventText(review.transition, review.directionChange, review.paymentDetail, review.documentDetail), "Загранпаспорт — принят");
  assert.equal(caseEventAuthorWord(review.author), "Айжан Т.");
  // Событие проверки на вирусы — это загрузка файла, а не заверение; автор — тот, кто загрузил.
  assert.equal(journalEventText(attest.transition, undefined, undefined, attest.documentDetail), "Загранпаспорт — файл загружен");
  assert.equal(caseEventAuthorWord(attest.author), "Бакыт А.");
  assert.equal(journalEventText(student.transition, undefined, undefined, student.documentDetail), "Аттестат — нужно исправить");
  assert.equal(caseEventAuthorWord(student.author), "Студент");
  assert.equal(caseEventAuthorWord(curator.author), "Админ EVO");
  assert.equal(unknown.author, null, "автор неизвестен — null, не догадка");
  assert.equal(caseEventAuthorWord(unknown.author), null);
  // occurred_at события документа — null, как с 132: время у него в documentDetail (прежнему приложению не мешает).
  assert.equal(review.occurredAt, null);
});

test("388: the reader without the documents right gets the document event as before — no time, no author, no title", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const { journalEventText, caseEventAuthorWord } = await import("../src/lib/v3/wording.ts");
  const [event] = parseProfileActivityPage(answer([docEvent(5, "document.version.review")]), ORG, CASE).events;
  assert.equal(event.occurredAt, null);
  assert.equal(event.at, null);
  assert.equal("author" in event, false);
  assert.equal("documentDetail" in event, false);
  assert.equal(caseEventAuthorWord(event.author), null);
  assert.equal(journalEventText(event.transition, undefined, undefined, event.documentDetail), "Версия документа проверена");
});

test("388: a document line without a title keeps the action's words; a staff name that fails the text check is not shown", async () => {
  const { parseCaseDocumentDetail, parseCaseEventAuthor } = await import("../src/lib/platform-case-history-detail.ts");
  const { journalEventText } = await import("../src/lib/v3/wording.ts");
  const untitled = parseCaseDocumentDetail({ at: "2026-10-05T10:00:00+00:00", title: null, decision: "unexpected" });
  assert.deepEqual(untitled, { at: "2026-10-05T10:00:00+00:00", title: null, decision: null });
  assert.equal(journalEventText("document.version.review", undefined, undefined, untitled), "Версия документа проверена");
  assert.deepEqual(parseCaseEventAuthor({ kind: "staff", name: "Bad\nname" }), { kind: "staff", name: null });
  assert.equal(parseCaseEventAuthor({ kind: "robot" }), null);
  assert.equal(parseCaseDocumentDetail({ at: "yesterday", title: "Паспорт" }), null);
});

test("388: a response that breaks the contract refuses the page instead of guessing", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const detail = { at: "2026-10-03T10:00:00+00:00", title: "Загранпаспорт", decision: "approved" };
  const bad = [
    // document_detail у события не документа
    { id: id(9802), action: "case.curator.set", target_kind: "overview", target_id: CASE, occurred_at: "2026-10-01T10:00:00+00:00", changed_fields: [], author: null, document_detail: detail },
    // document_detail без автора
    docEvent(5, "document.version.review", { document_detail: detail }),
    // момент документа не читается
    docEvent(5, "document.version.review", { author: null, document_detail: { ...detail, at: "03.10.2026" } }),
    // автор — не объект
    docEvent(5, "document.version.review", { author: "Айжан" }),
    // время документа в occurred_at (прежний контракт 132 остаётся)
    docEvent(5, "document.version.review", { occurred_at: "2026-10-03T10:00:00+00:00" }),
  ];
  for (const event of bad) {
    assert.throws(() => parseProfileActivityPage(answer([event]), ORG, CASE), /История дела сейчас недоступна/u, JSON.stringify(event));
  }
  assert.throws(() => parseProfileActivityPage({ ...answer([]), organization_id: id(2) }, ORG, CASE), /История дела сейчас недоступна/u, "чужая организация");
});

// «История» дела — одна хронология (решение владельца 03.12.2026): заметки, журнал и последнее сообщение переписки.
const LINKS = { overview: `/profile?case=${CASE}&tab=overview`, route: `/profile?case=${CASE}&tab=route`, money: null,
  documents: `/profile?case=${CASE}&tab=documents`, messages: `/inbox?case=${CASE}` };
const ev = (n, action, at, extra = {}) => ({ id: id(9000 + n), transition: action, role: "", at: null, href: `/profile?case=${CASE}&tab=overview`,
  changedFields: [], targetKind: "overview", occurredAt: at, targetId: CASE, ...extra });
const note = (n, at, body = `Заметка ${n}`) => ({ id: id(7000 + n), body, authorDisplayName: "Айжан Т.", createdAt: at });

test("history: one chronology newest first — what, when and who on every row; document rows named by their slot", async () => {
  const { caseHistory } = await import("../src/components/staff/profile/case-history-view.ts");
  const view = caseHistory({
    notes: { rows: [note(1, "2026-10-05T08:00:00.000Z", "Позвонили маме")], more: false },
    journal: { kind: "ready", next: null, events: [
      ev(1, "document.version.review", null, { targetKind: "documents", author: { kind: "staff", name: "Бакыт А." },
        documentDetail: { at: "2026-10-06T09:00:00+00:00", title: "Загранпаспорт", decision: "approved" } }),
      ev(2, "communication.message.record", "2026-10-06T08:00:00+00:00", { targetKind: "conversation", author: { kind: "system" } }),
      ev(3, "document.validation.attest", null, { targetKind: "documents" }),
      ev(4, "case.curator.set", "2026-10-04T08:00:00+00:00", { author: { kind: "system" } }),
      ev(5, "task.change", "2026-10-03T08:00:00+00:00", { targetKind: "task", href: `/calendar?case=${CASE}&task=x`, changedFields: ["due_on", "status"], author: { kind: "student" } }),
    ] },
    cursors: { notes: null, activity: null },
    chat: { kind: "ready", awaitState: "none", last: { authorName: "Студент", mine: true, text: "Добрый день", createdAt: "2026-10-07T08:00:00.000Z" } },
    links: LINKS,
    applications: [],
  });
  assert.deepEqual(view.items.map((item) => [item.kind, item.kind === "note" ? item.body : item.text, item.by]), [
    ["chat", "Добрый день", "Вы"],
    ["event", "Загранпаспорт — принят", "Бакыт А."],
    ["note", "Позвонили маме", "Айжан Т."],
    ["event", journalEvent("case.curator.set"), "Система"],
    ["event", journalEvent("task.change"), "Студент"],
  ]);
  const [, review, , curator, task] = view.items;
  assert.equal(review.at, "2026-10-06T09:00:00+00:00", "момент документа — из document_detail");
  assert.equal(review.href, LINKS.documents);
  assert.equal(curator.href, `/profile?case=${CASE}&tab=overview#case-facts`, "куратор — в «Сведениях» «Обзора»");
  assert.equal(task.href, `/calendar?case=${CASE}&task=x`);
  assert.ok(task.changed && task.changed.length > 0, "у задачи — что изменено");
  assert.ok(!view.items.some((item) => item.key === `activity:${id(9002)}`), "запись сообщения WhatsApp не строка истории");
  assert.ok(!view.items.some((item) => item.key === `activity:${id(9003)}`), "документ без момента (нет права на документы) не ставится во времени");
  assert.equal(view.older, null);
  assert.equal(view.journalForbidden, false);
});

test("history: paging through both streams shows every dated row exactly once and in order", async () => {
  const { caseHistory } = await import("../src/components/staff/profile/case-history-view.ts");
  const minute = (m) => new Date(Date.UTC(2026, 9, 1, 0, m)).toISOString();
  // Заметки реже в начале, события гуще в конце; среди событий — документ без момента (читатель без права на документы).
  const allNotes = [3, 4, 5, 40, 41, 42, 43, 70].map((m, i) => note(i + 1, minute(m)));
  const allEvents = [1, 2, 6, 7, 8, 9, 10, 11, 12, 44, 45, 60, 61, 62, 63, 64, 65].map((m, i) => ({ created: minute(m),
    event: i === 4 ? ev(i + 1, "document.version.review", null, { targetKind: "documents" })
      : ev(i + 1, "case.next.action.change", minute(m), { author: { kind: "system" } }) }));
  const desc = (a, b) => (b.t - a.t) || (b.id < a.id ? -1 : b.id > a.id ? 1 : 0);
  const notesPage = (cursor, limit) => {
    const rows = allNotes.map((n) => ({ n, t: Date.parse(n.createdAt), id: n.id })).sort(desc)
      .filter((r) => !cursor || r.t < Date.parse(cursor.createdAt) || (r.t === Date.parse(cursor.createdAt) && r.id < cursor.id));
    return { rows: rows.slice(0, limit).map((r) => r.n), more: rows.length > limit };
  };
  const journalPage = (cursor, limit) => {
    const rows = allEvents.map((e) => ({ e, t: Date.parse(e.created), id: e.event.id })).sort(desc)
      .filter((r) => !cursor || r.t < Date.parse(cursor.at) || (r.t === Date.parse(cursor.at) && r.id < cursor.id));
    const page = rows.slice(0, limit);
    return { kind: "ready", events: page.map((r) => r.e.event), next: rows.length > limit ? { at: page.at(-1).e.created, id: page.at(-1).id } : null };
  };
  for (const [noteLimit, eventLimit] of [[3, 4], [2, 5], [5, 2], [1, 1], [50, 50]]) {
    let cursors = { notes: null, activity: null };
    const seen = [];
    for (let guard = 0; guard < 100; guard += 1) {
      const view = caseHistory({ notes: notesPage(cursors.notes, noteLimit), journal: journalPage(cursors.activity, eventLimit),
        cursors, chat: null, links: LINKS, applications: [] });
      seen.push(...view.items.map((item) => item.key));
      if (!view.older) break;
      assert.notDeepEqual(view.older, cursors, `страница двигается (${noteLimit}/${eventLimit})`);
      cursors = view.older;
    }
    const expected = [...allNotes.map((n) => ({ key: `note:${n.id}`, t: Date.parse(n.createdAt), r: 0 })),
      ...allEvents.filter((e) => e.event.occurredAt).map((e) => ({ key: `activity:${e.event.id}`, t: Date.parse(e.created), r: 1 }))]
      .sort((a, b) => (b.t - a.t) || (a.r - b.r)).map((x) => x.key);
    assert.deepEqual(seen, expected, `заметки по ${noteLimit}, события по ${eventLimit}`);
  }
});

test("history: a reader without the journal still sees notes, and is told the journal is closed", async () => {
  const { caseHistory } = await import("../src/components/staff/profile/case-history-view.ts");
  const view = caseHistory({ notes: { rows: [note(1, "2026-10-05T08:00:00.000Z")], more: false }, journal: { kind: "forbidden" },
    cursors: { notes: null, activity: null }, chat: { kind: "forbidden" }, links: LINKS, applications: [] });
  assert.equal(view.journalForbidden, true);
  assert.deepEqual(view.items.map((item) => item.kind), ["note"]);
  assert.equal(view.older, null);
});

// Перенос по доске, итог закрытия, контакты и Портал (проверка CRM 30.12.2026). Сам ответ базы той же формы проверяет
// supabase/tests/platform_qa_history_search.sql.
const overview = (n, action, extra = {}) => ({ id: id(9900 + n), action, target_kind: "overview", target_id: CASE,
  occurred_at: "2026-10-01T10:00:00+00:00", changed_fields: [], author: { kind: "staff", name: "Айжан Т." }, ...extra });

test("history names the board move from stage to stage, the closing outcome, the contact edit and the opened Portal", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const { caseHistory } = await import("../src/components/staff/profile/case-history-view.ts");
  const move = (from, to, hidden = {}) => ({ from, to, hidden_before: false, hidden_after: false, ...hidden });
  const { events } = parseProfileActivityPage(answer([
    overview(6, "case.pipeline.move", { stage_change: move("documents", "ready_to_submit") }),
    overview(5, "case.lifecycle.change", { closure_detail: { from: "active", state: "closed", outcome: "enrolled" } }),
    overview(4, "student.contact.update"),
    overview(3, "student.portal.authority.activate"),
    overview(2, "case.pipeline.move", { stage_change: move("ready_to_submit", "ready_to_submit", { hidden_after: true }) }),
    overview(1, "case.lifecycle.change", { closure_detail: { from: "closed", state: "active", outcome: null } }),
  ]), ORG, CASE);
  const view = caseHistory({ notes: { rows: [], more: false }, journal: { kind: "ready", next: null, events },
    cursors: { notes: null, activity: null }, chat: null, links: LINKS, applications: [], boardRow: { targetCountry: "China" } });
  assert.deepEqual(view.items.map((item) => [item.text, item.by]), [
    ["Этап: Сбор документов → Подача", "Айжан Т."],
    ["Дело закрыто: Поступил", "Айжан Т."],
    ["Изменены контакты", "Айжан Т."],
    ["Открыт Портал", "Айжан Т."],
    ["Дело убрано из воронки", "Айжан Т."],
    [journalEvent("case.lifecycle.change"), "Айжан Т."],
  ]);
  assert.equal(view.items[0].href, "#case-header", "этап виден в шапке дела");
});

test("history stays readable when the move or closing detail is missing or unfamiliar", async () => {
  const { parseProfileActivityPage } = await import("../src/lib/v3/profile-activity-parse.ts");
  const { caseEventDetailLine, caseStageChangeLine, caseClosureLine } = await import("../src/lib/v3/case-event-words.ts");
  const events = parseProfileActivityPage(answer([
    overview(1, "case.pipeline.move"),
    overview(2, "case.pipeline.move", { stage_change: { from: "documents", to: "Unknown stage" } }),
    overview(3, "case.lifecycle.change", { closure_detail: "closed" }),
    // Лишнее поле у чужого действия не мешает странице: читаем только своё.
    overview(4, "case.curator.set", { stage_change: { from: "documents", to: "visa" }, extra: 1 }),
  ]), ORG, CASE).events;
  assert.deepEqual(events.map((event) => caseEventDetailLine(event)), [null, null, null, null]);
  assert.equal("stageChange" in events[3], false);
  assert.equal(caseStageChangeLine({ from: null, to: "visa", hiddenBefore: false, hiddenAfter: false }, "CN"), "Этап: Виза");
  assert.equal(caseStageChangeLine({ from: "visa", to: "visa", hiddenBefore: true, hiddenAfter: false }, "CN"), "Дело возвращено в воронку: Виза");
  // Этапы с общей колонкой доски не называются дважды: в Китае «Новые» стоит в «Сборе документов».
  assert.equal(caseStageChangeLine({ from: "new", to: "documents", hiddenBefore: false, hiddenAfter: false }, "CN"), "Этап: Сбор документов");
  assert.equal(caseClosureLine({ from: "active", state: "closed", outcome: null }), "Дело закрыто");
  assert.equal(caseClosureLine({ from: "active", state: "closed", outcome: "not_a_code" }), "Дело закрыто");
});
