#!/usr/bin/env node
// Сверяет базу с единым каталогом документов (src/lib/portal/document-catalog.ts, миграция 406; правило 1 «Один источник
// правды»: правило, которое живёт и в SQL, сверяет тест расхождения). Вход — вывод supabase/tests/platform_document_catalog_state.sql
// на последней цепочке миграций (scripts/test-runners/test-postgres-authorization.sh): одна строка «DOCUMENT_CATALOG_STATE <json>».
//
//   node --experimental-strip-types scripts/checks/check-document-catalog-sql.mjs <captured-output-file>
//
// Нужны только встроенные модули node и каталог (он импортирует JSON и тип), поэтому скрипт идёт в задании «Migration boundary»
// без `npm ci`. Выход 0 и одна строка итога; иначе 1 и список расхождений.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  COUNTRY_DOCUMENT_CHECKLISTS, DOCUMENT_GROUPS, DOCUMENT_KIND_CATALOG, DOCUMENT_KIND_LABELS, documentGroupLabel,
} from "../../src/lib/portal/document-catalog.ts";

export const DOCUMENT_CATALOG_STATE_MARKER = "DOCUMENT_CATALOG_STATE ";

/** Что база должна держать по каталогу — в той же форме, что печатает platform_document_catalog_state.sql. */
export function expectedDocumentCatalogState() {
  const checklist = (items) => items.map((item, index) => ({
    position: index + 1, label: item.label, groupLabel: documentGroupLabel(item.group), kind: item.kind, group: item.group,
  }));
  return {
    kinds: DOCUMENT_KIND_CATALOG.map((kind) => ({ code: kind.code, label: kind.label, group: kind.group })),
    groups: DOCUMENT_GROUPS.map((group) => ({ code: group.code, label: group.label })),
    aliases: Object.fromEntries(DOCUMENT_KIND_LABELS),
    checklists: Object.fromEntries(Object.entries(COUNTRY_DOCUMENT_CHECKLISTS).map(([key, items]) => [key, checklist(items)])),
  };
}

/**
 * Запись в виде для сравнения: ключи по алфавиту на всех уровнях. jsonb базы хранит ключи в своём порядке
 * (`{"code","group","label"}`), каталог — в порядке объявления, поэтому сравнивать надо значения, а не текст.
 */
export function canonicalCatalogEntry(value) {
  const sortKeys = (item) => {
    if (Array.isArray(item)) return item.map(sortKeys);
    if (item === null || typeof item !== "object") return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, sortKeys(item[key])]));
  };
  return JSON.stringify(sortKeys(value));
}

function sameList(name, actual, expected, problems) {
  const a = (actual ?? []).map(canonicalCatalogEntry);
  const e = expected.map(canonicalCatalogEntry);
  if (a.length === e.length && a.every((item, index) => item === e[index])) return;
  const missing = e.filter((item) => !a.includes(item));
  const extra = a.filter((item) => !e.includes(item));
  problems.push(`${name}: в базе ${a.length}, в каталоге ${e.length}`
    + (missing.length ? `; нет в базе: ${missing.join(", ")}` : "")
    + (extra.length ? `; лишнее в базе: ${extra.join(", ")}` : "")
    + (!missing.length && !extra.length ? "; другой порядок" : ""));
}

/** Список расхождений базы с каталогом; пустой — совпадают. */
export function compareDocumentCatalogState(actual, expected = expectedDocumentCatalogState()) {
  const problems = [];
  if (actual === null || typeof actual !== "object") return ["состояние базы не прочитано"];
  sameList("виды", actual.kinds, expected.kinds, problems);
  sameList("группы", actual.groups, expected.groups, problems);
  const pairs = (map) => Object.entries(map ?? {}).map(([label, kind]) => ({ label, kind }))
    .sort((left, right) => (left.label < right.label ? -1 : left.label > right.label ? 1 : 0));
  sameList("точные названия видов", pairs(actual.aliases), pairs(expected.aliases), problems);
  for (const direction of Object.keys(expected.checklists)) {
    sameList(`список ${direction}`, actual.checklists?.[direction], expected.checklists[direction], problems);
  }
  return problems;
}

export function parseDocumentCatalogState(output) {
  const lines = output.split("\n").filter((line) => line.startsWith(DOCUMENT_CATALOG_STATE_MARKER));
  if (lines.length !== 1) throw new Error(`ожидалась одна строка ${DOCUMENT_CATALOG_STATE_MARKER.trim()}, найдено ${lines.length}`);
  return JSON.parse(lines[0].slice(DOCUMENT_CATALOG_STATE_MARKER.length));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: check-document-catalog-sql.mjs <captured-output-file>");
    process.exit(1);
  }
  const problems = compareDocumentCatalogState(parseDocumentCatalogState(readFileSync(file, "utf8")));
  if (problems.length) {
    console.error("Каталог документов и база расходятся (src/lib/portal/document-catalog.ts против миграций):");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const expected = expectedDocumentCatalogState();
  console.log(`Document catalog matches the database: ${expected.kinds.length} kinds, ${expected.groups.length} groups, `
    + `${Object.keys(expected.aliases).length} exact labels, lists `
    + `${Object.entries(expected.checklists).map(([key, items]) => `${key} ${items.length}`).join(", ")}.`);
}
