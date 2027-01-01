// Пять направлений сотрудников (CN, MY, EUROPE, AE, TR) — из src/lib/study-countries.json (слово владельца 03.12.2026:
// «add direction to study-countries.json… derive the rest from it. In the DB, use one lookup table or a drift test»).
// Здесь — тест расхождения без новой таблицы (решение по воронке: без изменений базы): файл сверяется с ДЕЙСТВУЮЩИМИ
// определениями базы — последней миграцией, которая создаёт или пересоздаёт каждую функцию и таблицу со списком
// направлений. Старые определения — история, их не правят. Базы здесь нет: миграции читаются как текст.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  STAFF_DIRECTIONS,
  STUDY_COUNTRY_CODES,
  isStaffDirection,
  staffDirectionLabel,
  staffDirectionNote,
  studyCountryDirection,
} from "../src/lib/study-countries.ts";
import { ADMISSIONS_DIRECTIONS } from "../src/lib/platform-admissions-playbook-contract.ts";
import { STUDENT_APPLICATION_DIRECTIONS, studentApplicationCountryDirection } from "../src/lib/student-application-contract.ts";
import { AI_AGENT_DIRECTIONS, AI_AGENT_TOOLS } from "../src/lib/ai-agents/contract.ts";
import { ADMISSIONS_PIPELINE_DIRECTIONS } from "../src/lib/admissions-pipeline-steps.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const FILE = JSON.parse(read("src/lib/study-countries.json"));
const DIRECTIONS = ["CN", "MY", "EUROPE", "AE", "TR"];

test("the file: five directions in product order, a direction for each country, labels from the file", () => {
  assert.deepEqual([...STAFF_DIRECTIONS], DIRECTIONS);
  assert.deepEqual(FILE.directions.map((row) => row.code), DIRECTIONS);
  assert.deepEqual(Object.fromEntries(FILE.countries.map((row) => [row.code, row.direction])),
    { CN: "CN", MY: "MY", AE: "AE", TR: "TR", IT: "EUROPE", CZ: "EUROPE", PL: "EUROPE", AT: "EUROPE", DE: "EUROPE" });
  assert.equal(staffDirectionLabel("EUROPE"), "Европа");
  assert.equal(staffDirectionNote("EUROPE"), "Италия, Чехия, Польша, Австрия и Германия");
  assert.equal(staffDirectionNote("CN"), null);
  assert.equal(staffDirectionLabel("unknown"), null);
  assert.equal(isStaffDirection("IT"), false, "a study country is not a direction");
  assert.equal(studyCountryDirection("CZ"), "EUROPE");
  assert.equal(studyCountryDirection("PL"), "EUROPE");
  assert.equal(studyCountryDirection("DE"), "EUROPE");
  assert.equal(studyCountryDirection("FR"), null, "outside the product list");
  // Прежние европейские значения анкеты — EUROPE, как раньше.
  assert.equal(studentApplicationCountryDirection("DE"), "EUROPE");
  assert.equal(studentApplicationCountryDirection("IT"), "EUROPE");
  assert.equal(studentApplicationCountryDirection("CN"), "CN");
  assert.equal(studentApplicationCountryDirection("undecided"), null);
});

test("every TypeScript list of directions is the file's list", () => {
  for (const list of [ADMISSIONS_DIRECTIONS, STUDENT_APPLICATION_DIRECTIONS, AI_AGENT_DIRECTIONS]) {
    assert.equal(list, STAFF_DIRECTIONS, "the same frozen list, not a copy");
  }
  // Доски воронки — не направления (05.12.2026): у «Европы» своя доска у каждой страны, остальные — как направления.
  assert.deepEqual([...ADMISSIONS_PIPELINE_DIRECTIONS], [...STAFF_DIRECTIONS.filter((code) => code !== "EUROPE"), "IT", "CZ", "PL", "AT", "DE"]);
  // Схемы инструментов агентов отдают тот же список: любой enum с «EUROPE» — это весь список файла, а не своя копия.
  const enums = [...JSON.stringify(AI_AGENT_TOOLS).matchAll(/"enum":(\[[^\]]*"EUROPE"[^\]]*\])/gu)].map(([, list]) => JSON.parse(list));
  assert.ok(enums.length > 0, "схемы инструментов называют направления");
  for (const list of enums) assert.deepEqual(list, DIRECTIONS);
  // Ручных копий списка в коде нет (подписи-сокращения ИИ-раздела и слаги агентов — другой смысл, их ключи — не список).
  const offenders = [];
  for (const root of ["src/app", "src/components", "src/lib", "mobile/src"]) {
    for (const entry of readdirSync(new URL(`../${root}`, import.meta.url), { recursive: true })) {
      const path = `${root}/${String(entry).split("\\").join("/")}`;
      if (!/\.tsx?$/u.test(path) || path === "src/lib/study-countries.ts" || path.includes("__tests__")) continue;
      // Короткий массив-литерал строк, где есть "EUROPE" и ещё хотя бы два кода направлений, — копия списка, в любом порядке.
      const copies = [...read(path).matchAll(/\[([^[\]]{0,120})\]/gu)].filter(([, inner]) => {
        const codes = [...inner.matchAll(/["']([A-Z]+)["']/gu)].map(([, code]) => code);
        return codes.includes("EUROPE") && codes.filter((code) => DIRECTIONS.includes(code)).length >= 3;
      });
      if (copies.length > 0) offenders.push(path);
    }
  }
  assert.deepEqual(offenders, []);
});

/** Части миграции: функции (до закрывающего долларового тега), таблицы и ALTER TABLE — с именем объекта. */
function definitions(sql) {
  const parts = [];
  for (const match of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION ([\w.]+)\s*\(/gu)) {
    const tag = sql.slice(match.index).match(/\bAS\s+(\$[\w]*\$)/u);
    if (!tag) continue;
    const bodyStart = match.index + tag.index + tag[0].length;
    const end = sql.indexOf(tag[1], bodyStart);
    const text = sql.slice(match.index, end === -1 ? sql.length : end);
    // Перегрузки — разные функции: ключ — имя и типы параметров (без имён и умолчаний).
    const args = text.slice(match[0].length, text.indexOf(")")).split(",")
      .map((arg) => arg.replace(/\bDEFAULT\b.*$/isu, "").trim().split(/\s+/u).slice(-1)[0]?.toLowerCase() ?? "").join(",");
    parts.push({ at: match.index, key: `function ${match[1]}`, signature: args, text });
  }
  // DROP FUNCTION убирает именно эту перегрузку: её прежний текст больше не действует.
  for (const match of sql.matchAll(/DROP FUNCTION (?:IF EXISTS )?([\w.]+)\s*\(([^)]*)\)/gu)) {
    const args = match[2].split(",").map((arg) => arg.trim().split(/\s+/u).slice(-1)[0]?.toLowerCase() ?? "").join(",");
    parts.push({ at: match.index, key: `function ${match[1]}`, signature: args, drop: true });
  }
  for (const match of sql.matchAll(/ADD CONSTRAINT (\w+)\s+CHECK/gu)) {
    const end = sql.indexOf(";", match.index);
    parts.push({ at: match.index, key: `constraint ${match[1]}`, text: sql.slice(match.index, end === -1 ? sql.length : end) });
  }
  for (const match of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([\w.]+)\s*\(/gu)) {
    const end = sql.indexOf("\n);", match.index);
    parts.push({ at: match.index, key: `table ${match[1]}`, text: sql.slice(match.index, end === -1 ? sql.length : end) });
  }
  for (const match of sql.matchAll(/ALTER TABLE ([\w.]+)\s+ADD COLUMN (\w+)/gu)) {
    const end = sql.indexOf(";", match.index);
    parts.push({ at: match.index, key: `column ${match[1]}.${match[2]}`, text: sql.slice(match.index, end === -1 ? sql.length : end) });
  }
  return parts.sort((a, b) => a.at - b.at);
}

/** Списки-литералы, в которых есть 'EUROPE': `IN (...)` и `ARRAY[...]`. */
function directionLists(text) {
  return [...text.matchAll(/(?:IN\s*\(|ARRAY\s*\[)\s*('[A-Za-z]+'(?:::text)?(?:\s*,\s*'[A-Za-z]+'(?:::text)?)*)\s*[)\]]/giu)]
    .map((match) => [...match[1].matchAll(/'([A-Za-z]+)'/gu)].map(([, code]) => code))
    .filter((codes) => codes.includes("EUROPE"));
}

test("drift guard: the current database definitions hold exactly the file's directions", () => {
  const files = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => /^\d{3}_.*\.sql$/u.test(name)).sort();
  const latest = new Map();
  for (const name of files) {
    for (const part of definitions(read(`supabase/migrations/${name}`))) {
      const key = part.signature === undefined ? part.key : `${part.key}(${part.signature})`;
      if (part.drop) latest.delete(key);
      else latest.set(key, { name, text: part.text });
    }
  }
  const holders = [];
  for (const [key, { name, text }] of latest) {
    for (const codes of directionLists(text)) {
      holders.push(`${key.replace(/\(.*\)$/u, "")} (${name.slice(0, 3)})`);
      // Фильтры списков принимают ещё 'unknown' («Не указано»): это не направление.
      assert.deepEqual(codes.filter((code) => code !== "unknown"), DIRECTIONS, `${key} in ${name}`);
    }
  }
  // Где список действует сейчас (03.12.2026). Новое место — добавьте его сюда осознанно; исчезнувшее — уберите.
  // Миграции после этой задачи (385 — последняя на 03.12.2026): любой список с 'EUROPE' — где угодно, в том числе в
  // правке тела функции внутри DO-блока или в ADD CONSTRAINT, — ровно направления файла.
  for (const name of files.filter((file) => Number(file.slice(0, 3)) > 385)) {
    for (const codes of directionLists(read(`supabase/migrations/${name}`))) {
      assert.deepEqual(codes.filter((code) => code !== "unknown"), DIRECTIONS, name);
    }
  }
  assert.deepEqual([...new Set(holders)].sort(), [
    "column platform.student_cases.admissions_direction (137)",
    "function platform.admissions_direction_summary_v1 (183)",
    "function platform.import_sales_report_row_v1 (304)",
    "function platform.set_student_case_direction_v1 (292)",
    "function platform.staff_admissions_completed_cases_v1 (463)",
    "function platform.staff_admissions_pipeline_board_v1 (191)",
    "function platform.staff_organizational_details_save (154)",
    "function platform.staff_student_applications_v1 (177)",
    "function platform.staff_student_case_queue_counts_v1 (241)",
    "function platform.staff_student_case_queue_v1 (241)",
    "function platform_private.admissions_case_command (137)",
    "function platform_private.case_direction_change (302)",
    "function platform_private.staff_validate_role_scope (155)",
    "function platform_private.student_application_staff_org (177)",
    "table platform.staff_direction_assignments (154)",
    "table platform.staff_role_assignments (155)",
    "table platform_private.ai_agents (317)",
    "table platform_private.student_applications (177)",
  ].sort());
});

test("drift guard: the database rule «country → direction» (student_application_direction, 177) follows the file", () => {
  const files = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((name) => /^\d{3}_.*\.sql$/u.test(name)).sort();
  const defined = files.filter((name) => /CREATE (?:OR REPLACE )?FUNCTION platform_private\.student_application_direction\(/u.test(read(`supabase/migrations/${name}`)));
  assert.deepEqual(defined, ["177_platform_public_student_applications.sql"], "defined once; a later redefinition must be read here");
  const body = read(`supabase/migrations/${defined[0]}`).match(/FUNCTION platform_private\.student_application_direction[\s\S]*?\$\$;/u)?.[0] ?? "";
  const lists = [...body.matchAll(/IN \(([^)]*)\)/gu)].map(([, list]) => [...list.matchAll(/'([A-Z]{2})'/gu)].map(([, code]) => code));
  assert.equal(lists.length, 2);
  const [own, europe] = lists;
  assert.deepEqual(own, STUDY_COUNTRY_CODES.filter((code) => studyCountryDirection(code) === code), "countries that are their own direction");
  for (const code of STUDY_COUNTRY_CODES.filter((code) => studyCountryDirection(code) === "EUROPE")) assert.ok(europe.includes(code), code);
  for (const code of own) assert.equal(europe.includes(code), false, `${code} is its own direction, not EUROPE`);
  assert.match(body, /THEN 'EUROPE'/u);
});
