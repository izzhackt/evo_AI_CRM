// Шаги «Воронки поступления» по направлениям (уровень 1, решение владельца 03.12.2026): файлы
// src/content/pipelines/admissions/*.json, строгий разбор, ближайшая колонка, направление дела по стране,
// правило перемещения и защита от расхождения девяти ключей с базой. Базы здесь нет: миграции читаются как текст.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  ADMISSIONS_PIPELINE_DIRECTIONS,
  ADMISSIONS_PIPELINE_FILE_KEYS,
  admissionsMoveTargets,
  admissionsPipelineDirectionOfCountry,
  boardStageHint,
  boardStageLabel,
  boardStageNames,
  caseColumn,
  columnFor,
  columnForSteps,
  entryStage,
  isStageOnBoard,
  moveWritesNothing,
  admissionsNarrowStage,
  parseAdmissionsPipelineFile,
  pipelineStepsFor,
  stageLabel,
  stageTabFor,
} from "../src/lib/admissions-pipeline-steps.ts";
import {
  EMPTY_ADMISSIONS_DIRECT_DRAFT,
  admissionsDirectStageForCountry,
  buildAdmissionsDirectPayload,
  parseAdmissionsDirectPayload,
} from "../src/lib/admissions-direct-student-contract.ts";
import { ADMISSIONS_PIPELINE_STAGES } from "../src/lib/platform-admissions-pipeline-contract.ts";
import { studyCountryFromText } from "../src/lib/study-countries.ts";
import {
  admissionsPipelineAllCountriesParam,
  admissionsPipelineCountry,
  admissionsPipelineCountryGroups,
  admissionsPipelineDefaultCountry,
  admissionsPipelineReadFilter,
  admissionsPipelineUrlCountry,
  parseAdmissionsPipelineCountry,
  parseStaffOwnDirections,
} from "../src/lib/v3/admissions-pipeline-country.ts";
import { admissionsBoardReturnHref, parseAdmissionsBoardReturnTo } from "../src/lib/v3/admissions-board-return.ts";
import { admissionsStageFilterSteps, admissionsStageFilterWord } from "../src/lib/v3/stages.ts";
import { CHECK_STAGE_KEYS_401, widenedBy401 } from "./helpers/migration-401-stage-keys.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const json = (key) => JSON.parse(read(`src/content/pipelines/admissions/${key}.json`));

const NINE = [
  ["new", "Новые", "admission"],
  ["shortlist", "Подбор вузов", "admission"],
  ["documents", "Документы", "admission"],
  ["ready_to_submit", "Готовы к подаче", "admission"],
  ["awaiting_decision", "Ожидаем решения", "admission"],
  ["confirmed", "Поступление подтверждено", "visa"],
  ["visa", "Оформление визы", "visa"],
  ["predeparture", "Подготовка к выезду", "visa"],
  ["arrived", "Прибыл", "visa"],
].map(([key, label, tab]) => ({ key, label, tab }));

const CHINA = [
  ["documents", "Сбор документов", "admission"],
  ["ready_to_submit", "Подача", "admission"],
  ["awaiting_decision", "Ожидание", "admission"],
  ["confirmed", "Приглашение", "visa"],
  ["visa", "Виза", "visa"],
  ["predeparture", "Билеты & выезд", "visa"],
  ["arrived", "Прибыл", "visa"],
].map(([key, label, tab]) => ({ key, label, tab }));

test("files: one per board plus default, nothing else in the folder", () => {
  const files = readdirSync(new URL("../src/content/pipelines/admissions/", import.meta.url)).sort();
  assert.deepEqual(files, [...ADMISSIONS_PIPELINE_FILE_KEYS.map((key) => `${key}.json`), "SCHEMA.md"].sort());
  assert.deepEqual([...ADMISSIONS_PIPELINE_DIRECTIONS], ["CN", "MY", "AE", "TR", "IT", "CZ", "PL", "AT", "DE"]);
});

test("Europe: Italy, Czechia and Poland have their own boards (owner, 05.12.2026)", () => {
  const words = (board) => pipelineStepsFor(board).map((step) => step.label);
  assert.deepEqual(words("IT"), ["Сбор документов", "Подача", "Ожидание", "Приглашение", "Стипендия", "DDV", "Виза", "Билет"]);
  const czechPoland = ["Подача", "Жильё", "Виза", "Мед. страховка", "Подготовка к вылету"];
  assert.deepEqual(words("CZ"), czechPoland);
  assert.deepEqual(words("PL"), czechPoland);
  // Австрия и Германия (владелец, 17.12.2026): свои доски с шагами прежней общей доски «Европа».
  const europe = ["Новые", "Подбор вузов", "Документы", "Готовы к подаче", "Ожидаем решения", "Поступление подтверждено",
    "Оформление визы", "Подготовка к выезду", "Прибыл"];
  assert.deepEqual(words("AT"), europe);
  assert.deepEqual(words("DE"), europe);
  assert.equal(entryStage("AT"), "new");
  assert.equal(entryStage("DE"), "new");
  assert.equal(entryStage("IT"), "documents");
  assert.equal(entryStage("CZ"), "ready_to_submit");
  // Фаза шага («Поступление» или «Виза и выезд») — только цвет чипа и дорожки: доска одна с 15.12.2026.
  const admission = (board) => pipelineStepsFor(board).filter((step) => stageTabFor(step.key, board) === "admission").map((step) => step.label);
  assert.deepEqual(admission("IT"), ["Сбор документов", "Подача", "Ожидание"]);
  assert.deepEqual(admission("PL"), ["Подача"]);
  // Страна дела выбирает доску; направление сотрудников «Европа» — не доска (фильтр «Направление» берёт общий файл).
  for (const [country, board] of [["Италия", "IT"], ["Czechia", "CZ"], ["PL", "PL"], ["Польша", "PL"], ["CN", "CN"], ["ОАЭ", "AE"]]) {
    assert.equal(admissionsPipelineDirectionOfCountry(country), board, country);
  }
  assert.equal(admissionsPipelineDirectionOfCountry("Германия"), "DE");
  assert.equal(admissionsPipelineDirectionOfCountry("Austria"), "AT");
  assert.equal(admissionsPipelineDirectionOfCountry("Франция"), null);
  assert.deepEqual(pipelineStepsFor("EUROPE").map((step) => step.key), [...ADMISSIONS_PIPELINE_STAGES]);
  // Дело Италии в шаге, которого нет на её доске, стоит в ближайшей колонке; Чехия и Польша — так же.
  assert.equal(stageLabel("new", "IT"), "Сбор документов");
  assert.equal(stageLabel("arrived", "IT"), "Билет");
  assert.equal(stageLabel("documents", "CZ"), "Подача");
  assert.equal(stageLabel("awaiting_decision", "CZ"), "Подача", "equal distance — the earlier column");
  assert.equal(stageLabel("confirmed", "CZ"), "Жильё");
  assert.equal(stageLabel("ddv", "PL"), "Виза");
  assert.equal(isStageOnBoard("scholarship", "CZ"), false);
  assert.equal(isStageOnBoard("insurance", "PL"), true);
});

test("China has seven steps (owner, 14.12.2026: «Прибыл» is back); other directions keep today's nine steps; «Все страны» has every known step", () => {
  assert.deepEqual(pipelineStepsFor("CN").map((step) => ({ ...step })), CHINA);
  assert.equal(entryStage("CN"), "documents");
  const phase = (tab) => pipelineStepsFor("CN").filter((step) => step.tab === tab).map((step) => step.key);
  assert.deepEqual(phase("admission"), ["documents", "ready_to_submit", "awaiting_decision"]);
  assert.deepEqual(phase("visa"), ["confirmed", "visa", "predeparture", "arrived"]);
  for (const direction of ["MY", "AE", "TR"]) {
    assert.deepEqual(pipelineStepsFor(direction).map((step) => ({ ...step })), NINE, String(direction));
    assert.equal(entryStage(direction), "new", String(direction));
  }
  for (const direction of [null, undefined, "unknown"]) {
    assert.deepEqual(pipelineStepsFor(direction).map((step) => step.key), [...ADMISSIONS_PIPELINE_STAGES], String(direction));
    assert.deepEqual(pipelineStepsFor(direction).filter((step) => NINE.some((nine) => nine.key === step.key)).map((step) => ({ ...step })), NINE);
    assert.equal(entryStage(direction), "new", String(direction));
  }
});

test("a label is one line in its file", () => {
  // «Изменение подписи — правка одной строки»: каждый label стоит на своей строке JSON.
  for (const key of ADMISSIONS_PIPELINE_FILE_KEYS) {
    const lines = read(`src/content/pipelines/admissions/${key}.json`).split("\n");
    for (const step of json(key).steps) {
      assert.equal(lines.filter((line) => line.trim() === `"label": ${JSON.stringify(step.label)},`).length, 1, `${key}: ${step.label}`);
    }
  }
});

test("the strict parser refuses every bad file shape (a bad file breaks the build and this test)", () => {
  const good = json("cn");
  const bad = (mutate, key = "cn") => {
    const copy = structuredClone(key === "cn" ? good : json(key));
    mutate(copy);
    return () => parseAdmissionsPipelineFile(copy, key);
  };
  assert.doesNotThrow(() => parseAdmissionsPipelineFile(good, "cn"));
  assert.throws(() => parseAdmissionsPipelineFile(good, "europe"), /unknown file key/u);
  assert.throws(() => parseAdmissionsPipelineFile(good, "my"), /\$\.direction: not MY/u);
  assert.throws(bad((file) => { file.extra = 1; }), /unknown key extra/u);
  assert.throws(bad((file) => { delete file.entryStage; }), /missing entryStage/u);
  assert.throws(bad((file) => { file.schemaVersion = 2; }), /schemaVersion: not 1/u);
  assert.throws(bad((file) => { file.steps = []; }), /not a non-empty array/u);
  assert.throws(bad((file) => { file.steps[0].key = "intake"; }), /\.key: not one of/u);
  assert.throws(bad((file) => { file.steps[1].key = "documents"; }), /duplicate step/u);
  assert.throws(bad((file) => { file.steps.reverse(); }), /out of the order|admission step after a visa step/u);
  assert.throws(bad((file) => { [file.steps[0], file.steps[1]] = [file.steps[1], file.steps[0]]; }), /out of the order/u);
  assert.throws(bad((file) => { file.steps[3].tab = "admission"; file.steps[2].tab = "visa"; }), /admission step after a visa step/u);
  assert.throws(bad((file) => { for (const step of file.steps) step.tab = "admission"; }), /no step on tab visa/u);
  assert.throws(bad((file) => { file.steps[0].tab = "other"; }), /\.tab: not one of/u);
  assert.throws(bad((file) => { file.steps[0].label = ""; }), /\.label: empty/u);
  assert.throws(bad((file) => { file.steps[0].label = " Подача"; }), /\.label: empty/u);
  assert.throws(bad((file) => { file.steps[0].label = "x".repeat(41); }), /longer than 40/u);
  assert.throws(bad((file) => { file.steps[1].label = file.steps[0].label; }), /duplicate label/u);
  assert.throws(bad((file) => { file.steps[0].note = "?"; }), /unknown key note/u);
  assert.throws(bad((file) => { file.entryStage = "new"; }), /entryStage: not a step of this board/u);
  assert.throws(bad((file) => { file.steps.pop(); }, "default"), /default needs all known steps/u);
});

test("nearest column: a case in a step its board lacks is shown, never dropped", () => {
  // Китай: `new` и `shortlist` — «Сбор документов», `scholarship` — «Приглашение»; `arrived` — своя колонка «Прибыл».
  assert.equal(columnFor("new", "CN"), "documents");
  assert.equal(columnFor("shortlist", "CN"), "documents");
  assert.equal(columnFor("scholarship", "CN"), "confirmed");
  assert.equal(columnFor("arrived", "CN"), "arrived");
  assert.equal(stageLabel("new", "CN"), "Сбор документов");
  assert.equal(stageLabel("arrived", "CN"), "Прибыл");
  assert.equal(stageTabFor("new", "CN"), "admission");
  assert.equal(stageTabFor("arrived", "CN"), "visa");
  for (const stage of ADMISSIONS_PIPELINE_STAGES) {
    assert.ok(isStageOnBoard(columnFor(stage, "CN"), "CN"), stage);
    assert.equal(columnFor(stage, null), stage, "«Все страны» shows every step in its own column");
    if (NINE.some((step) => step.key === stage)) assert.equal(columnFor(stage, "MY"), stage);
  }
  // Шаги досок Европы (401) на доске из девяти шагов стоят в ближайшей колонке.
  assert.equal(columnFor("scholarship", "MY"), "confirmed");
  assert.equal(columnFor("ddv", "MY"), "visa");
  assert.equal(columnFor("insurance", "MY"), "visa");
  // Равное расстояние — более ранний шаг: карточка не забегает вперёд.
  const steps = [{ key: "new", label: "A", tab: "admission" }, { key: "documents", label: "B", tab: "admission" }, { key: "visa", label: "C", tab: "visa" }];
  assert.equal(columnForSteps(steps, "shortlist"), "new");
  assert.equal(columnForSteps(steps, "awaiting_decision"), "documents");
  assert.equal(columnForSteps(steps, "insurance"), "visa");
  // Сырой ключ не становится словом.
  assert.equal(stageLabel("intake", "CN"), null);
  assert.equal(stageLabel(null), null);
});

test("move rule: a step off the case's board is refused", () => {
  assert.equal(isStageOnBoard("new", "CN"), false);
  assert.equal(isStageOnBoard("shortlist", "CN"), false);
  assert.equal(isStageOnBoard("insurance", "CN"), false);
  assert.equal(isStageOnBoard("arrived", "CN"), true, "«Прибыл» — шаг доски Китая с 14.12.2026: дело можно перенести в него");
  assert.equal(isStageOnBoard("documents", "CN"), true);
  assert.equal(isStageOnBoard("new", "MY"), true);
  assert.equal(isStageOnBoard("new", null), true);
  assert.equal(isStageOnBoard("intake", null), false);
  // Серверное действие: шаг проверяется по стране дела из его чтения; «Отменить» и «Вернуть в воронку» (с версией)
  // возвращают дело туда, где оно было, и не проверяются.
  const action = read("src/lib/platform-admissions-pipeline-actions.ts");
  assert.match(action, /if \(!input\.remove && input\.expectedVersion === undefined\) \{/u);
  assert.match(action, /const view = await getPlatformStudentCaseView\(actor, input\.studentCaseId\);/u);
  assert.match(action, /if \(!isStageOnBoard\(input\.stage, admissionsPipelineDirectionOfCountry\(country\)\)\) \{\s*return \{ \.\.\.fallback, status: "not_on_board" \};/u);
  assert.ok(action.indexOf('status: "not_on_board"') < action.indexOf("await moveCasePipeline("), "refused before the database is asked");
  // Доска отказывает ещё до запроса, а меню не предлагает такие шаги. Бросок в свою колонку ничего не пишет; меню
  // предлагает шаг колонки делу, чей шаг на доске не стоит (Китай: `new` → «Сбор документов»).
  const engine = read("src/components/staff/admissions-board/useAdmissionsBoard.ts");
  assert.match(engine, /if \(!target\.remove && !isStageOnBoard\(target\.stage, admissionsPipelineDirectionOfCountry\(previousRow\.targetCountry\)\)\) \{/u);
  const chinese = { pipelineStage: "new", targetCountry: "CN" };
  assert.equal(moveWritesNothing(chinese, "documents", "drag", "CN"), true, "бросок в свою колонку не пишет");
  assert.equal(moveWritesNothing(chinese, "documents", "menu", "CN"), false, "явный выбор этой колонки в меню переводит дело");
  assert.equal(moveWritesNothing(chinese, "documents", "drag", null), true, "на «Все страны» карточка стоит там же");
  assert.equal(moveWritesNothing(chinese, "new", "menu", null), true, "тот же шаг");
  assert.equal(moveWritesNothing(chinese, "visa", "drag", null), false);
  // Меню «Переместить в…» (`admissionsMoveTargets`): все шаги доски одним списком — и поступление, и виза с выездом
  // (одна доска, 15.12.2026), — кроме шага самого дела и шагов, которых нет на доске его страны.
  const keys = (board, row) => admissionsMoveTargets(board, row).map((step) => step.key);
  assert.deepEqual(keys("CN", { pipelineStage: "documents", targetCountry: "CN" }),
    ["ready_to_submit", "awaiting_decision", "confirmed", "visa", "predeparture", "arrived"]);
  assert.deepEqual(keys("CN", { pipelineStage: "new", targetCountry: "Китай" }),
    ["documents", "ready_to_submit", "awaiting_decision", "confirmed", "visa", "predeparture", "arrived"], "дело вне доски Китая переводят в её шаг");
  assert.deepEqual(keys(null, { pipelineStage: "awaiting_decision", targetCountry: "CN" }),
    ["documents", "ready_to_submit", "confirmed", "visa", "predeparture", "arrived"], "«Все страны»: китайскому делу — только шаги Китая");
  assert.deepEqual(keys("PL", { pipelineStage: "visa", targetCountry: "PL" }), ["ready_to_submit", "confirmed", "insurance", "predeparture"]);
  assert.deepEqual(keys(null, { pipelineStage: "new", targetCountry: null }), ADMISSIONS_PIPELINE_STAGES.filter((stage) => stage !== "new"));
});

test("without one country («Все страны», «Европа», «Этап» without a country) a step shows the words of all its countries (№8)", () => {
  assert.equal(boardStageLabel("ready_to_submit", null), "Подача / Готовы к подаче");
  assert.equal(boardStageLabel("documents", null), "Сбор документов / Документы");
  assert.equal(boardStageLabel("insurance", null), "Мед. страховка", "one word when the countries agree");
  assert.equal(boardStageLabel("confirmed", "CZ"), "Жильё", "a country board keeps its own word");
  assert.equal(boardStageLabel("intake", null), null);
  assert.equal(boardStageHint("ready_to_submit", null), null, "two words fit the header, nothing to hint");
  assert.equal(boardStageHint("confirmed", "CZ"), null);
  // Three words or more would make a four-line header: the word of the shared file, and every name in the hint.
  assert.equal(boardStageLabel("confirmed", "EUROPE"), "Поступление подтверждено");
  assert.equal(boardStageHint("confirmed", "EUROPE"), "Приглашение / Жильё / Поступление подтверждено");
  assert.equal(boardStageLabel("predeparture", null), "Подготовка к выезду");
  assert.equal(boardStageHint("predeparture", null), "Билеты & выезд / Подготовка к выезду / Билет / Подготовка к вылету");
  // Whatever word a case shows on its own board, the names of the general column of the same step include it.
  for (const board of ADMISSIONS_PIPELINE_DIRECTIONS) {
    for (const step of pipelineStepsFor(board)) {
      assert.ok(boardStageNames(step.key, null).includes(step.label), `${board} ${step.key}`);
    }
  }
  // The move menu of the general board names the steps like its columns.
  const words = (board, row) => admissionsMoveTargets(board, row).map((step) => step.label);
  assert.ok(words(null, { pipelineStage: "documents", targetCountry: "CN" }).includes("Подача / Готовы к подаче"));
  assert.ok(words("CN", { pipelineStage: "documents", targetCountry: "CN" }).includes("Подача"));
  // The «Этап» filter of «Студенты»: general words without a country, the country's own word with one.
  const option = (direction) => admissionsStageFilterSteps(direction).find((step) => step.key === "ready_to_submit").label;
  assert.equal(option(null), "Подача / Готовы к подаче");
  assert.equal(option("EUROPE"), "Подача / Готовы к подаче");
  assert.equal(option("CN"), "Подача");
  assert.equal(option("MY"), "Готовы к подаче");
  assert.equal(admissionsStageFilterWord("ready_to_submit", null), "Подача / Готовы к подаче");
  assert.equal(admissionsStageFilterWord("ready_to_submit", "CN"), "Подача");
});

test("the board places every card by columnFor and takes its steps from the «Страна» filter", () => {
  const engine = read("src/components/staff/admissions-board/useAdmissionsBoard.ts");
  const board = read("src/components/staff/admissions-pipeline-next/AdmissionsBoardNext.tsx");
  assert.match(engine, /const direction = admissionsPipelineDirectionOfCountry\(query\.country\);/u);
  // Колонка получает дела, отобранные поиском (`cards`), и раскладывает их тем же columnOf.
  assert.match(board, /rows=\{cards\.filter\(\(row\) => board\.columnOf\(row\) === stage\)\}/u);
  assert.doesNotMatch(board, /row\.pipelineStage === stage/u, "no card is filtered by its raw step");
  // Что фильтр «Страна» доходит до чтения доски, проверяет поведением тест страницы в tests/ui-next-students.test.mjs
  // («открывается страной куратора…»): страница вызывается и смотрится, с какой страной читается доска.
});

test("direction of a case: the «Страна» rule of the board (study_country_from_text, 284) in TypeScript", () => {
  assert.equal(admissionsPipelineDirectionOfCountry("CN"), "CN");
  assert.equal(admissionsPipelineDirectionOfCountry(" Китай "), "CN");
  assert.equal(admissionsPipelineDirectionOfCountry("China"), "CN");
  assert.equal(admissionsPipelineDirectionOfCountry("United Arab Emirates"), "AE");
  assert.equal(admissionsPipelineDirectionOfCountry("IT"), "IT");
  assert.equal(admissionsPipelineDirectionOfCountry("Czech Republic"), "CZ");
  assert.equal(admissionsPipelineDirectionOfCountry("Germany"), "DE");
  assert.equal(admissionsPipelineDirectionOfCountry("France"), null);
  assert.equal(admissionsPipelineDirectionOfCountry(null), null);
  // Одно правило везде (доска, действие, «Студенты», шапка дела, переписка): только страна дела.
  for (const path of ["src/components/staff/students/StudentsQueueTable.tsx", "src/components/staff/profile/CaseHeader.tsx",
    "src/app/(staff)/messages/page.tsx", "src/components/staff/students-next/students-next-model.ts"]) {
    assert.match(read(path), /admissionsPipelineDirectionOfCountry\((?:item\.)?row\.targetCountry\)/u, path);
  }
  // Зеркало SQL: каждое написание из функции 284 даёт тот же код, коды стран — сами себя.
  const sql = read("supabase/migrations/284_platform_student_country_choice.sql");
  const body = sql.match(/CREATE FUNCTION platform_private\.study_country_from_text[\s\S]*?\$\$;/u)?.[0] ?? "";
  // Польша (399) дописывает свои написания в эту функцию проверенным фрагментом.
  const poland = read("supabase/migrations/399_platform_poland_country.sql").match(/\$new\$WHEN 'чешская республика' THEN 'CZ'\s*(WHEN[\s\S]*?)\$new\$/u)?.[1] ?? "";
  // Австрия и Германия (452) — так же, после написаний Польши.
  const austriaGermany = read("supabase/migrations/452_platform_austria_germany_countries.sql").match(/\$new\$WHEN 'republic of poland' THEN 'PL'\s*(WHEN[\s\S]*?)\$new\$/u)?.[1] ?? "";
  const pairs = [...(body + poland + austriaGermany).matchAll(/WHEN '([^']+)' THEN '([A-Z]{2})'/gu)].map(([, text, code]) => [text, code]);
  assert.ok(pairs.length >= 20, `spellings: ${pairs.length}`);
  for (const [text, code] of pairs) {
    assert.equal(studyCountryFromText(text), code, text);
    assert.equal(studyCountryFromText(text.toUpperCase()), code, `${text} in capitals`);
  }
  const codes = read("supabase/migrations/452_platform_austria_germany_countries.sql").match(/SELECT ARRAY\[([^\]]+)\]::TEXT\[\]/u)?.[1] ?? "";
  for (const code of codes.match(/[A-Z]{2}/gu) ?? []) assert.equal(studyCountryFromText(code.toLowerCase()), code);
  // Больше написаний, чем знает SQL, в TypeScript нет: иначе доска и фильтр «Страна» разошлись бы.
  const tsSpellings = read("src/lib/study-countries.ts").match(/const COUNTRY_SPELLINGS[\s\S]*?\}\);/u)?.[0] ?? "";
  const tsCount = [...tsSpellings.matchAll(/(?:"[^"]+"|[a-z]+): "[A-Z]{2}"/gu)].length;
  assert.equal(tsCount, pairs.length);
});

test("drift guard: the TypeScript keys equal the database lists (401 CHECK; 251 move, 281/287 lists widened by 401)", () => {
  const list = (sql) => [...sql.matchAll(/'([a-z_]+)'/gu)].map(([, key]) => key);
  assert.deepEqual(CHECK_STAGE_KEYS_401, [...ADMISSIONS_PIPELINE_STAGES], "401 CHECK");
  const move = read("supabase/migrations/251_platform_pipeline_move_undo.sql")
    .match(/p_stage <> ALL \(ARRAY\[([\s\S]*?)\]\)/u)?.[1] ?? "";
  assert.deepEqual(list(widenedBy401(move)), [...ADMISSIONS_PIPELINE_STAGES], "move_case_pipeline_v2");
  for (const file of ["281_platform_admissions_direct_student.sql", "287_platform_admissions_direct_update.sql"]) {
    const stages = widenedBy401(read(`supabase/migrations/${file}`)).match(/stages CONSTANT TEXT\[\] := ARRAY\[([\s\S]*?)\]/u)?.[1] ?? "";
    assert.deepEqual(list(stages), [...ADMISSIONS_PIPELINE_STAGES], file);
  }
  // move_case_pipeline_v2 и CHECK не переопределены позже (кроме 401): иначе этот тест сверял бы устаревшие списки.
  const later = readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .filter((name) => /^\d{3}_/u.test(name) && Number(name.slice(0, 3)) > 251 && Number(name.slice(0, 3)) !== 401)
    .filter((name) => /CREATE (?:OR REPLACE )?FUNCTION platform\.move_case_pipeline_v2|pipeline_stage_check|CHECK\s*\(\s*pipeline_stage IN \(/u.test(read(`supabase/migrations/${name}`)));
  assert.deepEqual(later, []);
});

test("drift guard: the database keeps China cases off the steps before the China board's first column (29.12)", () => {
  // Правило живёт в триггере базы и в `cn.json`; действует последнее определение функции триггера.
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  const trigger = readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()
    .flatMap((name) => read(`supabase/migrations/${name}`)
      .match(/CREATE (?:OR REPLACE )?FUNCTION platform_private\.student_case_china_entry_stage\([\s\S]*?\n\$\$;/gu) ?? [])
    .at(-1);
  assert.ok(trigger, "platform_private.student_case_china_entry_stage");
  const rewritten = [...trigger.match(/NEW\.pipeline_stage IN \(([^)]*)\)/u)[1].matchAll(/'([a-z_]+)'/gu)].map(([, key]) => key);
  const country = trigger.match(/study_country_from_text\(NEW\.target_country\) = '([A-Z]{2})'/u)[1];
  const stored = trigger.match(/NEW\.pipeline_stage := '([a-z_]+)'/u)[1];

  assert.equal(country, "CN");
  assert.equal(admissionsPipelineDirectionOfCountry(country), "CN", "the board of the country is the China board");
  assert.equal(stored, entryStage(country), "the database stores the China board's entry step");
  assert.deepEqual(rewritten, ADMISSIONS_PIPELINE_STAGES.slice(0, ADMISSIONS_PIPELINE_STAGES.indexOf(stored)),
    "every step before the entry step is rewritten: «Новые» and «Подбор вузов»");
  for (const stage of rewritten) {
    assert.equal(isStageOnBoard(stage, country), false, `${stage} is not a column of the China board`);
    assert.equal(columnFor(stage, country), stored, `a ${stage} case stands in the entry column`);
  }
});

test("«Добавить студента»: the case starts on the entry step of its country and only on a step of its board", () => {
  assert.equal(admissionsDirectStageForCountry("", "new", "CN"), "documents");
  assert.equal(admissionsDirectStageForCountry("CN", "documents", "MY"), "new");
  assert.equal(admissionsDirectStageForCountry("MY", "visa", "CN"), "visa", "a step chosen by hand stays when the board has it");
  assert.equal(admissionsDirectStageForCountry("MY", "arrived", "CN"), "arrived", "«Прибыл» есть и у Китая: выбранный шаг остаётся");
  assert.equal(admissionsDirectStageForCountry("MY", "shortlist", "CN"), "documents", "a step the new board lacks falls back");
  const draft = (country, stage) => ({ ...EMPTY_ADMISSIONS_DIRECT_DRAFT, firstName: "Тест", lastName: "Тестов", phone: "+996555000000", country, stage });
  const china = buildAdmissionsDirectPayload(draft("CN", "new"), "2026-12-03");
  assert.equal(china.ok, false);
  assert.equal(china.errors.stage, "Выберите этап.");
  const ok = buildAdmissionsDirectPayload(draft("CN", "documents"), "2026-12-03");
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(buildAdmissionsDirectPayload(draft("MY", "new"), "2026-12-03").ok, true);
  // Сервер разбирает тот же черновик заново и отказывает так же.
  assert.notEqual(parseAdmissionsDirectPayload(ok.payload), null);
  assert.equal(parseAdmissionsDirectPayload({ ...ok.payload, pipelineStage: "new" }), null);
});

test("страна доски по умолчанию: одно направление с одной страной — она; иначе все страны; адрес главнее (04.12.2026)", () => {
  assert.equal(admissionsPipelineDefaultCountry(["MY"]), "MY");
  assert.equal(admissionsPipelineDefaultCountry(["CN"]), "CN");
  assert.equal(admissionsPipelineDefaultCountry(["TR", "TR"]), "TR", "повтор направления — одно направление");
  assert.equal(admissionsPipelineDefaultCountry(["AE", "XX", null]), "AE", "незнакомые значения не считаются");
  assert.equal(admissionsPipelineDefaultCountry([]), null);
  assert.equal(admissionsPipelineDefaultCountry(["CN", "MY"]), null, "два направления — какую страну открыть, не ясно");
  assert.equal(admissionsPipelineDefaultCountry(["EUROPE"]), "EUROPE", "куратор Европы открывает весь раздел «Европа» (17.12.2026)");
  // Ответ базы читается терпимо: лишние ключи и незнакомые коды пропускаются, кривой ответ — нет направлений (все страны).
  assert.deepEqual(parseStaffOwnDirections({ schemaVersion: 1, directions: ["MY"] }), ["MY"]);
  assert.deepEqual(parseStaffOwnDirections({ schemaVersion: 2, directions: ["CN", "XX", "CN"], extra: true }), ["CN"]);
  for (const bad of [null, [], "MY", { directions: "MY" }, {}]) assert.deepEqual(parseStaffOwnDirections(bad), [], JSON.stringify(bad));

  assert.deepEqual(parseAdmissionsPipelineCountry(undefined), { kind: "absent" });
  assert.deepEqual(parseAdmissionsPipelineCountry(""), { kind: "absent" });
  assert.deepEqual(parseAdmissionsPipelineCountry("all"), { kind: "all" });
  assert.deepEqual(parseAdmissionsPipelineCountry("MY"), { kind: "country", code: "MY" });
  assert.deepEqual(parseAdmissionsPipelineCountry("EUROPE"), { kind: "group", code: "EUROPE" });
  for (const bad of ["CN_X", "europe", "Europe", "unknown"]) assert.equal(parseAdmissionsPipelineCountry(bad), null, bad);

  const absent = { kind: "absent" }, all = { kind: "all" }, cn = { kind: "country", code: "CN" };
  assert.equal(admissionsPipelineCountry(absent, "MY"), "MY");
  assert.equal(admissionsPipelineCountry(absent, null), null);
  assert.equal(admissionsPipelineCountry(all, "MY"), null, "явное «все страны» главнее страны куратора");
  assert.equal(admissionsPipelineCountry(cn, "MY"), "CN", "явная страна главнее");
  assert.equal(admissionsPipelineUrlCountry(absent, "MY"), "MY", "ссылки несут страну, которую видно");
  assert.equal(admissionsPipelineUrlCountry(absent, null), null);
  assert.equal(admissionsPipelineUrlCountry(all, null), "all");
  assert.equal(admissionsPipelineAllCountriesParam(absent, "MY"), "all");
  assert.equal(admissionsPipelineAllCountriesParam(absent, null), null);
  assert.equal(admissionsPipelineAllCountriesParam(cn, null), "all");

  // «Назад» с дела хранит явное «все страны».
  assert.equal(admissionsBoardReturnHref({ country: "all" }), "/admissions-pipeline?country=all");
  assert.equal(parseAdmissionsBoardReturnTo("/admissions-pipeline?country=all"), "/admissions-pipeline?country=all");
  assert.equal(parseAdmissionsBoardReturnTo("/admissions-pipeline?country=EUROPE"), "/admissions-pipeline?country=EUROPE");
  assert.equal(parseAdmissionsBoardReturnTo("/admissions-pipeline?country=ASIA"), null);
});

test("«Европа» — раздел фильтра «Страна»: весь раздел по направлению, внутри — пять стран по стране дела (17.12.2026)", () => {
  assert.deepEqual(admissionsPipelineCountryGroups(), ["EUROPE"], "раздел только у направления, где стран больше одной");
  const group = parseAdmissionsPipelineCountry("EUROPE");
  assert.equal(admissionsPipelineCountry(group, null), "EUROPE");
  assert.equal(admissionsPipelineCountry(group, "CN"), "EUROPE", "явный раздел главнее страны куратора");
  assert.equal(admissionsPipelineUrlCountry(group, null), "EUROPE", "ссылки и «Назад» с дела хранят раздел");
  // Чтение: раздел — направлением, страна — страной, «все страны» — без отбора.
  assert.deepEqual(admissionsPipelineReadFilter("EUROPE"), { country: null, direction: "EUROPE" });
  assert.deepEqual(admissionsPipelineReadFilter("IT"), { country: "IT", direction: null });
  assert.deepEqual(admissionsPipelineReadFilter(null), { country: null, direction: null });
  // Колонки раздела — общий файл со всеми двенадцатью шагами: у стран Европы разные доски, каждая карточка стоит в своём шаге.
  assert.equal(admissionsPipelineDirectionOfCountry("EUROPE"), null);
  assert.deepEqual(pipelineStepsFor(admissionsPipelineDirectionOfCountry("EUROPE")).map((step) => step.key), [...ADMISSIONS_PIPELINE_STAGES]);
});

test("цвета этапов доски (04.12.2026): у каждого кода этапа свой цвет, ≥ 3:1 к белому листу, без красного бренда", () => {
  const css = read("src/app/(staff)/staff.css");
  const channel = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const luminance = (hex) => { const [r, g, b] = channel(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const colours = new Map();
  for (const stage of ADMISSIONS_PIPELINE_STAGES) {
    const hex = new RegExp(`--stage-${stage}: (#[0-9a-f]{6});`, "u").exec(css)?.[1];
    assert.ok(hex, `${stage}: цвет задан токеном`);
    assert.match(css, new RegExp(`\\[data-stage-tone="${stage}"\\] \\{ --stage-tone: var\\(--stage-${stage}\\); \\}`, "u"), `${stage}: правило по коду этапа`);
    assert.ok(1.05 / (luminance(hex) + 0.05) >= 3, `${stage}: ${hex} ≥ 3:1 к белому`);
    colours.set(stage, hex);
  }
  assert.equal(new Set(colours.values()).size, ADMISSIONS_PIPELINE_STAGES.length, "цвета разные");
  assert.ok(![...colours.values()].includes("#d70217"), "красный бренда — не цвет этапа");
  const extra = [...css.matchAll(/--stage-([a-z_]+): #/gu)].map(([, code]) => code).filter((code) => !ADMISSIONS_PIPELINE_STAGES.includes(code));
  assert.deepEqual(extra, [], "лишних цветов для несуществующих этапов нет");
});

test("a card stands on a shared board where its own case shows it (№8)", () => {
  const card = (pipelineStage, targetCountry) => ({ pipelineStage, targetCountry });
  // Италия и Китай не имеют шага `new`: в деле «Сбор документов», значит и на «Все страны» — он же.
  assert.equal(caseColumn(card("new", "IT"), null), "documents");
  assert.equal(caseColumn(card("new", "CN"), "EUROPE"), "documents");
  // Чехия начинает с подачи: не «Новые».
  assert.equal(caseColumn(card("new", "CZ"), null), "ready_to_submit");
  // Где шаг есть, колонка его; без известной страны — как есть.
  assert.equal(caseColumn(card("new", "MY"), null), "new");
  assert.equal(caseColumn(card("new", null), null), "new");
  assert.equal(caseColumn(card("ddv", "IT"), "IT"), "ddv");
});

test("the narrow board opens on the column that holds the card, not on its stored stage (№8)", () => {
  // Итальянское дело в `new` на «Все страны» стоит в «Сбор документов» — узкий вид открывает эту колонку, а не пустые «Новые».
  assert.equal(admissionsNarrowStage(null, [{ pipelineStage: "new", targetCountry: "IT" }], null), "documents");
  assert.equal(admissionsNarrowStage("EUROPE", [{ pipelineStage: "new", targetCountry: "CZ" }], null), "ready_to_submit");
  assert.equal(admissionsNarrowStage(null, [{ pipelineStage: "new", targetCountry: "MY" }], null), "new");
});
