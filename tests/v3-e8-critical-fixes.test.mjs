// Э8.11 «Критичные правки» (PLAN_CHANGES 28.09, «Э8»): имена в «Студентах»,
// доска поступления на телефоне и источник в «Добавить лида». Журнал
// действий — в tests/v3-settings-journal-contract.test.mjs. Браузерные
// проверки — статические стенды: students-static-render.cjs (1440/1280/390),
// boards-static-render.cjs (--screenshots и --hydrate, телефон 390) и
// requests-static-render.cjs --manual-lead-form.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

import { admissionsNarrowStage } from "../src/lib/admissions-pipeline-steps.ts";
import { LEAD_CHANNEL_UNKNOWN_HINT, LEAD_CHANNELS } from "../src/lib/lead-channel-contract.ts";
import { MANUAL_LEAD_SOURCE_REQUIRED, MANUAL_LEAD_SOURCES } from "../src/lib/platform-manual-lead-contract.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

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

test("phone admissions board opens on the ?stage= stage, else the first stage with cases, else the first", () => {
  const rows = (...stages) => stages.map((pipelineStage) => ({ pipelineStage }));
  // Пустой первый этап не открывается, если дела есть дальше.
  assert.equal(admissionsNarrowStage(null, "admission", rows("documents", "awaiting_decision"), null), "documents");
  assert.equal(admissionsNarrowStage(null, "admission", rows("new", "documents"), undefined), "new");
  // Все этапы раздела пусты (дела только в другом разделе) — первый.
  assert.equal(admissionsNarrowStage(null, "admission", rows("visa"), null), "new");
  assert.equal(admissionsNarrowStage(null, "visa", [], null), "confirmed");
  assert.equal(admissionsNarrowStage(null, "visa", rows("new", "predeparture"), null), "predeparture");
  // `?stage=` раздела — открыт он, даже пустой: обновление страницы сохраняет выбор.
  assert.equal(admissionsNarrowStage(null, "admission", rows("documents"), "awaiting_decision"), "awaiting_decision");
  // Этап другого раздела или чужое слово — не учитываются.
  assert.equal(admissionsNarrowStage(null, "admission", rows("documents"), "visa"), "documents");
  assert.equal(admissionsNarrowStage(null, "admission", rows("documents"), "<script>"), "documents");
  // Доска Китая (`cn.json`): первый шаг раздела — «Сбор документов»; дело в `new` стоит в этой колонке.
  assert.equal(admissionsNarrowStage("CN", "admission", [], null), "documents");
  assert.equal(admissionsNarrowStage("CN", "visa", rows("arrived"), null), "arrived");
  assert.equal(admissionsNarrowStage("CN", "visa", rows("insurance"), null), "visa", "a step off the board opens its nearest column");
  assert.equal(admissionsNarrowStage("CN", "admission", rows("new"), "new"), "documents", "a step off the board is not opened");
});

test("phone admissions board: the page passes ?stage= and the picker (or a followed card) writes it back without a server round trip", () => {
  const page = read("src/app/(staff)/admissions-pipeline/page.tsx");
  assert.match(page, /stage\?: string \| string\[\];/u);
  assert.match(page, /requestedStage=\{singleValue\(params\.stage\) \?\? null\}/u);
  // Этап телефона ведёт движок доски (`useAdmissionsBoard`), общий у доски «Нового вида»; выбор «Этап» рисует сама доска.
  const board = [read("src/components/staff/admissions-pipeline-next/AdmissionsBoardNext.tsx"), read("src/components/staff/admissions-board/useAdmissionsBoard.ts")].join("\n");
  assert.match(board, /useState<AdmissionsPipelineStage>\(\(\) => admissionsNarrowStage\(direction, tab, rows, requestedStage\)\)/u);
  assert.match(board, /setPreviousTab\(tab\);\s*setNarrowStage\(admissionsNarrowStage\(direction, tab, rows, requestedStage\)\);/u);
  assert.match(board, /onChange=\{\(event\) => board\.chooseNarrowStage\(event\.target\.value as AdmissionsPipelineStage\)\}/u);
  // Список, последовавший за карточкой после ответа сервера, тоже пишет адрес.
  assert.match(board, /function showStage\(stage: AdmissionsPipelineStage\) \{\s*if \(stageTabFor\(stage, direction\) === tab\) chooseNarrowStage\(columnFor\(stage, direction\)\);\s*\}/u);
  // Поздний ответ сервера после ухода с доски не пишет `?stage=` в чужой адрес.
  assert.match(board, /setNarrowStage\(next\);\s*if \(window\.location\.pathname !== basePath\) return;/u);
  assert.match(board, /search\.set\("stage", next\);\s*window\.history\.replaceState\(null, "", `\$\{window\.location\.pathname\}\?\$\{search\.toString\(\)\}`\);/u);
  assert.doesNotMatch(board, /useState<AdmissionsPipelineStage>\(pipelineTabSteps\(direction, tab\)\[0\]/u);
});

test("«Добавить лида»: the source opens on «Не выбрано», is required, and lists the five old keys plus the two of 06.10", () => {
  // Решение 06.10 («Маркетинг», миграция 264) уточняет Э8.11: добавлены `instagram` и `whatsapp_manual`;
  // сам `whatsapp` по-прежнему не ручной (очередь «Заявки» 221/250 берёт `website` и `whatsapp`).
  assert.deepEqual(Object.keys(MANUAL_LEAD_SOURCES), ["office", "phone_call", "referral", "website", "other", "instagram", "whatsapp_manual"]);
  assert.equal(MANUAL_LEAD_SOURCES.instagram, "Instagram Direct");
  assert.equal(MANUAL_LEAD_SOURCES.whatsapp_manual, "WhatsApp (вручную)");
  assert.equal(Object.hasOwn(MANUAL_LEAD_SOURCES, "whatsapp"), false);
  assert.equal(MANUAL_LEAD_SOURCE_REQUIRED, "Выберите источник");
  const form = read("src/components/staff/ManualLeadForm.tsx");
  assert.match(form, /<select name="source" required defaultValue=""/u);
  assert.match(form, /<option value="">Не выбрано<\/option>\{Object\.entries\(MANUAL_LEAD_SOURCES\)\.map/u);
  assert.match(form, /event\.currentTarget\.setCustomValidity\(MANUAL_LEAD_SOURCE_REQUIRED\);/u);
  assert.match(form, /onChange=\{\(event\) => \{ event\.currentTarget\.setCustomValidity\(""\); setSourceMissing\(false\); \}\}/u);
  assert.match(form, /aria-invalid=\{sourceMissing \|\| undefined\} aria-describedby=\{sourceMissing \? sourceErrorId : undefined\}/u);
  assert.match(form, /\{sourceMissing \? <span id=\{sourceErrorId\} role="alert" className="mt-1 block t-body-compact text-danger">\{MANUAL_LEAD_SOURCE_REQUIRED\}<\/span> : null\}/u);
  assert.match(form, /source_required: `\$\{MANUAL_LEAD_SOURCE_REQUIRED\}\.`/u);
  // «Откуда узнал»: обязательное, без значения по умолчанию, «Не известно» последним, подсказка «Спросите клиента».
  assert.match(form, /<select name="channel" required defaultValue=""/u);
  assert.match(form, /<option value="">Не выбрано<\/option>\{Object\.entries\(LEAD_CHANNELS\)\.map/u);
  assert.match(form, /LEAD_CHANNEL_UNKNOWN_HINT/u);
  assert.deepEqual(Object.values(LEAD_CHANNELS), ["Instagram — реклама", "Instagram — посты и профиль", "Сайт и поиск", "Рекомендация", "Другое", "Не известно"]);
  assert.equal(Object.keys(LEAD_CHANNELS).at(-1), "unknown");
  assert.equal(LEAD_CHANNEL_UNKNOWN_HINT, "Спросите клиента");
});

/**
 * Серверное действие — настоящий модуль с подменёнными границами (смотрящий,
 * права, запись лида, кеш Next). Не Supabase и не живой сервер.
 */
function manualLeadAction() {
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
    "./platform-guards": { requirePlatformStaffActor: async () => ({ organizationId: "org" }) },
    "./platform-manual-lead-contract": compile("src/lib/platform-manual-lead-contract.ts"),
    "./lead-channel-contract": compile("src/lib/lead-channel-contract.ts"),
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
