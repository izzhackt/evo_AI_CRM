// Э8.11 «Критичные правки» (PLAN_CHANGES 28.09, «Э8»): имена в «Студентах»,
// доска поступления на телефоне и источник в «Добавить лида». Журнал
// действий — в tests/v3-settings-journal-contract.test.mjs. Браузерные
// проверки — статические стенды: students-static-render.cjs (1440/1280/390),
// boards-static-render.cjs (--screenshots и --hydrate, телефон 390) и
// requests-static-render.cjs --manual-lead-form.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { admissionsNarrowStage } from "../src/lib/admissions-pipeline-steps.ts";
import { LEAD_CHANNEL_UNKNOWN_HINT, LEAD_CHANNELS } from "../src/lib/lead-channel-contract.ts";
import { MANUAL_LEAD_SOURCE_REQUIRED, MANUAL_LEAD_SOURCES, PERSON_NAME_LIMIT } from "../src/lib/platform-manual-lead-contract.ts";
import { VIEW_ONLY_MESSAGE } from "../src/lib/view-as.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Настоящий модуль приложения без сборки: `@/…` и соседи читаются из `src`, серверные действия — заглушки. */
function loader(overrides = {}) {
  const require = createRequire(import.meta.url);
  const cache = new Map();
  const load = (path) => {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const file = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`]
      .find((name) => /\.tsx?$/u.test(name) && existsSync(new URL(`../${name}`, import.meta.url))) ?? assert.fail(base);
    new Function("require", "module", "exports", code)((id) => {
      if (id in overrides) return overrides[id];
      if (id.startsWith("@/")) return load(file(join("src", id.slice(2))));
      if (id.startsWith(".")) return load(file(join(dirname(path), id)));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  };
  return load;
}

test("«Студенты»: the student column is at least 14rem, the name wraps to two lines, stage and curator grow from a fixed minimum", () => {
  const table = read("src/components/staff/students/StudentsQueueTable.tsx");
  // Каждая строка — своя сетка: у каждой колонки постоянный минимум и доля
  // (fit-content развёл бы колонки строк). Этап и куратор растут с таблицей:
  // от 1366 «ждёт принятия» помещается под именем куратора одной строкой.
  assert.match(table, /const WIDE_COLUMNS = "@min-\[60rem\]\/students:grid-cols-\[minmax\(14rem,1\.4fr\)_minmax\(0,1\.5fr\)_minmax\(5\.25rem,\.5fr\)_minmax\(7\.5rem,\.9fr\)_minmax\(6\.5rem,\.9fr\)_minmax\(11rem,\.9fr\)_2\.75rem\]/u);
  assert.match(table, /const WIDE_COLUMNS_MINE = "@min-\[60rem\]\/students:grid-cols-\[minmax\(14rem,1\.4fr\)_minmax\(0,1\.8fr\)_minmax\(5\.25rem,\.5fr\)_minmax\(7\.5rem,\.9fr\)_minmax\(11rem,1fr\)_2\.75rem\]/u);
  assert.doesNotMatch(table, /grid-cols-\[[^\]]*fit-content/u);
  // Имя-ссылка строки: до двух строк, полное имя — в подсказке.
  const link = table.match(/<Link\s+href=\{links\.open\}[\s\S]*?<\/Link>/u)?.[0] ?? "";
  assert.match(link, /title=\{row\.studentDisplayName\}/u);
  assert.match(link, /className="line-clamp-2 break-words t-item text-fg /u);
  assert.doesNotMatch(link, /\btruncate\b/u);
  // Строка «направление · уровень» по-прежнему в одну строку.
  assert.match(table, /<span className="block truncate t-meta text-fg-2" title=\{meta\}>/u);
});

test("phone admissions board opens on the ?stage= stage, else the first stage with cases, else the first (one board for all steps since 15.12.2026)", () => {
  const rows = (...stages) => stages.map((pipelineStage) => ({ pipelineStage }));
  // Пустой первый этап не открывается, если дела есть дальше — на всей доске, от «Новые» до «Прибыл».
  assert.equal(admissionsNarrowStage(null, rows("documents", "awaiting_decision"), null), "documents");
  assert.equal(admissionsNarrowStage(null, rows("new", "documents"), undefined), "new");
  assert.equal(admissionsNarrowStage(null, rows("visa"), null), "visa", "дела только в шагах визы — открыт их шаг, а не пустой первый");
  assert.equal(admissionsNarrowStage(null, rows("predeparture", "arrived"), null), "predeparture");
  assert.equal(admissionsNarrowStage(null, [], null), "new", "все этапы пусты — первый");
  // `?stage=` доски — открыт он, даже пустой: обновление страницы сохраняет выбор; шаги визы — тоже.
  assert.equal(admissionsNarrowStage(null, rows("documents"), "awaiting_decision"), "awaiting_decision");
  assert.equal(admissionsNarrowStage(null, rows("documents"), "visa"), "visa");
  // Чужое слово не учитывается.
  assert.equal(admissionsNarrowStage(null, rows("documents"), "<script>"), "documents");
  // Доска Китая (`cn.json`): первый шаг — «Сбор документов»; дело в `new` стоит в этой колонке.
  assert.equal(admissionsNarrowStage("CN", [], null), "documents");
  assert.equal(admissionsNarrowStage("CN", rows("arrived"), null), "arrived");
  assert.equal(admissionsNarrowStage("CN", rows("insurance"), null), "visa", "a step off the board opens its nearest column");
  assert.equal(admissionsNarrowStage("CN", rows("new"), "new"), "documents", "a step off the board is not opened");
});

test("phone admissions board: the page passes ?stage= and the picker (or a followed card) writes it back without a server round trip", () => {
  const page = read("src/app/(staff)/admissions-pipeline/page.tsx");
  assert.match(page, /stage\?: string \| string\[\];/u);
  assert.match(page, /requestedStage=\{singleValue\(params\.stage\) \?\? null\}/u);
  // Этап телефона ведёт движок доски (`useAdmissionsBoard`), общий у доски «Нового вида»; выбор «Этап» рисует сама доска.
  const board = [read("src/components/staff/admissions-pipeline-next/AdmissionsBoardNext.tsx"), read("src/components/staff/admissions-board/useAdmissionsBoard.ts")].join("\n");
  // Что открытый этап и выбор «Этап» берутся из адреса, проверяет разметка в tests/ui-next-pipelines.test.mjs.
  // Список, последовавший за карточкой после ответа сервера, тоже пишет адрес.
  assert.match(board, /function showStage\(stage: AdmissionsPipelineStage\) \{\s*chooseNarrowStage\(columnFor\(stage, direction\)\);\s*\}/u);
  // Поздний ответ сервера после ухода с доски не пишет `?stage=` в чужой адрес.
  assert.match(board, /setNarrowStage\(next\);\s*if \(window\.location\.pathname !== basePath\) return;/u);
  assert.match(board, /search\.set\("stage", next\);\s*window\.history\.replaceState\(null, "", `\$\{window\.location\.pathname\}\?\$\{search\.toString\(\)\}`\);/u);
});

test("«Добавить лида»: the source opens on «Не выбрано», is required, and lists the five old keys plus the two of 06.10", () => {
  // Решение 06.10 («Маркетинг», миграция 264) уточняет Э8.11: добавлены `instagram` и `whatsapp_manual`;
  // сам `whatsapp` по-прежнему не ручной (очередь «Заявки» 221/250 берёт `website` и `whatsapp`).
  assert.deepEqual(Object.keys(MANUAL_LEAD_SOURCES), ["office", "phone_call", "referral", "website", "other", "instagram", "whatsapp_manual"]);
  assert.equal(MANUAL_LEAD_SOURCES.instagram, "Instagram Direct");
  assert.equal(MANUAL_LEAD_SOURCES.whatsapp_manual, "WhatsApp (вручную)");
  assert.equal(Object.hasOwn(MANUAL_LEAD_SOURCES, "whatsapp"), false);
  assert.equal(MANUAL_LEAD_SOURCE_REQUIRED, "Выберите источник");
  assert.deepEqual(Object.values(LEAD_CHANNELS), ["Instagram — реклама", "Instagram — посты и профиль", "Сайт и поиск", "Рекомендация", "Другое", "Не известно"]);
  assert.equal(Object.keys(LEAD_CHANNELS).at(-1), "unknown");
  assert.equal(LEAD_CHANNEL_UNKNOWN_HINT, "Спросите клиента");
});

const LOAD = loader();
const renderLeadFields = (props) => renderToStaticMarkup(createElement(LOAD("src/components/staff/ManualLeadFields.tsx").ManualLeadFields, {
  idPrefix: "f", problems: {}, ownerId: "o", owners: [{ id: "o", displayName: "Менеджер Тестов" }], channelUnknown: false, ...props,
}));
const selectOf = (html, name) => new RegExp(`<select name="${name}"[^>]*>.*?</select>`, "su").exec(html)[0];
const optionsOf = (html, name) => [...selectOf(html, name).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/gu)].map(([, value, label]) => [value, label]);
const errorUnder = (html, name) => new RegExp(`<span id="f-${name}" role="alert"[^>]*>([^<]*)</span>`, "u").exec(html)?.[1] ?? null;

test("«Добавить лида»: both required choices open on «Не выбрано»; «Не известно» explains itself", () => {
  const html = renderLeadFields({});
  assert.match(html, /<span[^>]*>Источник<\/span><select name="source" required=""/u);
  assert.match(html, /<span[^>]*>Откуда узнал<\/span><select name="channel" required=""/u);
  assert.deepEqual(optionsOf(html, "source"), [["", "Не выбрано"], ...Object.entries(MANUAL_LEAD_SOURCES)]);
  assert.deepEqual(optionsOf(html, "channel"), [["", "Не выбрано"], ...Object.entries(LEAD_CHANNELS)]);
  assert.match(selectOf(html, "source"), /<option value="" selected="">/u);
  assert.match(selectOf(html, "channel"), /<option value="" selected="">/u);
  assert.doesNotMatch(html, /role="alert"|aria-invalid/u);
  assert.match(renderLeadFields({ channelUnknown: true }), /<select name="channel"[^>]*aria-describedby="f-hint"[\s\S]*<span id="f-hint"[^>]*>Спросите клиента<\/span>/u);
});

// QA №15: общее «Проверьте имя, контакт и дату» не называло поле.
test("«Добавить лида» names the field to fix, and each error stands under its own field", () => {
  const { manualLeadProblems, MANUAL_LEAD_FIELDS } = LOAD("src/lib/platform-manual-lead-fields.ts");
  const problems = (values) => manualLeadProblems(new Map(Object.entries({ name: "Тест Синтетический", phone: "+996 555 000 000",
    source: "phone_call", channel: "unknown", owner_id: "66666666-7777-4888-8999-000000000000", ...values })));
  assert.deepEqual(problems({}), {});
  assert.deepEqual(problems({ phone: "", email: "a@example.test" }), {}, "email instead of a phone");
  assert.deepEqual(problems({ next_action: "Позвонить", due_date: "2027-01-05" }), {});
  for (const [values, field] of [
    [{ name: "  " }, "name"], [{ name: "А".repeat(301) }, "name"], [{ name: "Тест\u0007" }, "name"],
    [{ phone: "abc" }, "phone"], [{ phone: "+996 5" }, "phone"], [{ phone: "" }, "phone"],
    [{ email: "a@b" }, "email"], [{ source: "" }, "source"], [{ channel: "" }, "channel"], [{ owner_id: "" }, "owner_id"],
    [{ due_date: "2027-01-05" }, "next_action"], [{ next_action: "Позвонить" }, "due_date"],
    [{ next_action: "Позвонить", due_date: "2027-02-30" }, "due_date"],
  ]) {
    const found = problems(values);
    assert.deepEqual(Object.keys(found), [field], JSON.stringify(values).slice(0, 80));
    assert.match(found[field], /\S/u);
  }
  const all = manualLeadProblems(new Map());
  assert.deepEqual(Object.keys(all), MANUAL_LEAD_FIELDS.filter((field) => all[field]));
  const html = renderLeadFields({ problems: all });
  for (const field of ["name", "phone", "source", "channel"]) {
    assert.equal(errorUnder(html, field), all[field], field);
    const control = new RegExp(`<(?:input|select)[^>]*\\bname="${field}"[^>]*>`, "u").exec(html)[0];
    assert.match(control, /aria-invalid="true"/u, field);
    assert.match(control, new RegExp(`aria-describedby="f-${field}"`, "u"), field);
  }
  assert.equal(errorUnder(html, "email"), null, "an empty email is not an error of its own");
});

/**
 * Серверное действие — настоящий модуль с подменёнными границами (смотрящий,
 * права, запись лида, кеш Next). Не Supabase и не живой сервер.
 */
function manualLeadAction(actor = { organizationId: "org" }) {
  const require = createRequire(import.meta.url);
  const compile = (path, boundary = () => undefined) => {
    const code = ts.transpileModule(read(path), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    const compiled = { exports: {} };
    new Function("require", "module", "exports", code)((id) => boundary(id) ?? require(id), compiled, compiled.exports);
    return compiled.exports;
  };
  const created = [];
  const touches = [];
  let leadId = null;
  const action = compile("src/lib/platform-manual-lead-actions.ts", (id) => ({
    "./platform-access.ts": { isStaffPreview: () => false, staffHasPermission: () => true },
    "next/cache": { revalidatePath() {} },
    "./platform-guards": { requirePlatformStaffActor: async () => actor },
    "./platform-manual-lead-fields": loader()("src/lib/platform-manual-lead-fields.ts"),
    "./v3/lead-channel-source": {
      leadTouchRequestId: (formRequestId, kind, leadId) => `touch:${kind}:${formRequestId}:${leadId}`,
      recordLeadTouch: async (_actor, input) => { touches.push(input); return { status: "saved" }; },
    },
    "./platform-sales-register-contract": compile("src/lib/platform-sales-register-contract.ts", (inner) => (
      inner === "./money-currencies.ts" ? compile("src/lib/money-currencies.ts") : undefined)),
    "./server/action-form-fields": compile("src/lib/server/action-form-fields.ts", (inner) => (inner === "server-only" ? {} : undefined)),
    "./v3/manual-lead-source": {
      createManualLead: async (_actor, input) => {
        created.push(input);
        return { status: "duplicate", requestId: input.requestId, leadId };
      },
    },
  })[id]);
  return { createManualLeadAction: action.createManualLeadAction, created, touches, setLeadId: (id) => { leadId = id; } };
}

test("a person's name has one length limit when the lead is added and when the card is edited", async () => {
  const { createManualLeadAction, created } = manualLeadAction();
  const requestId = "11111111-2222-4333-8444-555555555555";
  const add = (name) => {
    const data = new FormData();
    for (const [key, value] of Object.entries({
      request_id: requestId, name, phone: "+996 555 000 000", email: "", source: "phone_call", channel: "unknown",
      owner_id: "66666666-7777-4888-8999-000000000000", direction: "", next_action: "", due_date: "",
    })) data.set(key, value);
    return createManualLeadAction({ status: "idle", requestId, leadId: null }, data);
  };
  assert.equal((await add("Я".repeat(PERSON_NAME_LIMIT + 1))).status, "invalid");
  assert.equal(created.length, 0, "a name longer than the limit is not written");
  assert.equal((await add("Я".repeat(PERSON_NAME_LIMIT))).status, "duplicate");
  assert.equal(created.length, 1);
  // The card edit is checked by the database (migration 457): the same number, or the two layers have drifted.
  const edit = read("supabase/migrations/457_platform_person_contact_edit.sql").match(/length\(new_name\) NOT BETWEEN 1 AND (\d+)/u);
  assert.equal(Number(edit?.[1]), PERSON_NAME_LIMIT);
});

test("«Добавить лида» on the server: no source is «Выберите источник», an unknown key stays invalid, a chosen key is saved as is", async () => {
  const { createManualLeadAction, created, touches, setLeadId } = manualLeadAction();
  const requestId = "11111111-2222-4333-8444-555555555555";
  const form = (source, channel = "unknown") => {
    const data = new FormData();
    for (const [key, value] of Object.entries({
      request_id: requestId, name: "Тест Синтетический", phone: "+996 555 000 000", email: "", source, channel,
      owner_id: "66666666-7777-4888-8999-000000000000", direction: "", next_action: "", due_date: "",
    })) data.set(key, value);
    return data;
  };
  const idle = { status: "idle", requestId, leadId: null };
  assert.deepEqual(await createManualLeadAction(idle, form("")), { status: "source_required", requestId, leadId: null });
  assert.deepEqual(await createManualLeadAction(idle, form("   ")), { status: "source_required", requestId, leadId: null });
  assert.equal(created.length, 0, "nothing is written without a source");
  for (const unknown of ["whatsapp", "Звонок"]) {
    assert.equal((await createManualLeadAction(idle, form(unknown))).status, "invalid", unknown);
  }
  assert.equal(created.length, 0);
  // «Откуда узнал» обязательно: без него — свой ответ, неизвестный ключ — invalid, ничего не пишется.
  assert.deepEqual(await createManualLeadAction(idle, form("phone_call", "")), { status: "channel_required", requestId, leadId: null });
  assert.equal((await createManualLeadAction(idle, form("phone_call", "facebook"))).status, "invalid");
  assert.equal(created.length, 0);
  assert.equal((await createManualLeadAction(idle, form("phone_call"))).status, "duplicate");
  assert.deepEqual(created.map((input) => input.source), ["phone_call"]);
  // Лид не назван сервером (duplicate без id) — касание некуда ставить, это делается в Lead 360.
  assert.equal(touches.length, 0);
  // Новые ручные источники принимаются как есть; payload создания не получил поля канала.
  setLeadId("77777777-8888-4999-8aaa-bbbbbbbbbbbb");
  for (const source of ["instagram", "whatsapp_manual"]) assert.equal((await createManualLeadAction(idle, form(source, "instagram_ads"))).status, "duplicate", source);
  assert.deepEqual(created.map((input) => input.source), ["phone_call", "instagram", "whatsapp_manual"]);
  assert.ok(created.every((input) => !Object.hasOwn(input, "channel")), "create_manual_sales_lead payload is unchanged");
  // Отдельное касание staff_manual с id, производным от id формы и лида, на лида из ответа.
  assert.deepEqual(touches, ["instagram", "whatsapp_manual"].map(() => ({
    leadId: "77777777-8888-4999-8aaa-bbbbbbbbbbbb", channel: "instagram_ads", kind: "staff_manual",
    requestId: "touch:staff_manual:" + requestId + ":77777777-8888-4999-8aaa-bbbbbbbbbbbb",
  })));
});

test("«Добавить лида» in «Смотреть как» answers «только просмотр» and writes nothing", async () => {
  const { createManualLeadAction, created } = manualLeadAction({ organizationId: "org", viewOnly: true });
  const requestId = "11111111-2222-4333-8444-555555555555";
  const data = new FormData();
  for (const [key, value] of Object.entries({
    request_id: requestId, name: "Тест Синтетический", phone: "+996 555 000 000", email: "", source: "phone_call", channel: "unknown",
    owner_id: "66666666-7777-4888-8999-000000000000", direction: "", next_action: "", due_date: "",
  })) data.set(key, value);
  assert.deepEqual(await createManualLeadAction({ status: "idle", requestId, leadId: null }, data), { status: "view_only", requestId, leadId: null });
  assert.equal(created.length, 0);
});

// QA №48 и №25: два действия после сохранения — отдельные, а запрет «Смотреть как» не выглядит как сбой.
test("«Добавить лида» after the answer: both next actions are offered, and view-only says so", () => {
  const { ManualLeadOutcome } = LOAD("src/components/staff/ManualLeadOutcome.tsx");
  const outcome = (state, extra = {}) => renderToStaticMarkup(createElement(ManualLeadOutcome, {
    state: { requestId: "r", leadId: null, ...state }, pending: false, conflictUnchecked: false, onAnother() {}, onContinue() {}, ...extra,
  }));
  const saved = outcome({ status: "saved", leadId: "l" });
  assert.match(saved, /<a [^>]*href="\/profile\?id=l"/u);
  assert.match(saved, /<button type="button"/u);
  const viewing = outcome({ status: "view_only" });
  assert.ok(viewing.includes(VIEW_ONLY_MESSAGE));
  assert.doesNotMatch(viewing, /<button|<a /u, "повторять нечего");
});
