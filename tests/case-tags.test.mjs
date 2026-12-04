// Теги дела (миграция 397, решение владельца 04.12.2026): правила имени перед записью, терпимый разбор ответов базы и
// раздел «Теги» в «Сведениях» дела (настоящий компонент, серверные действия подменены). Права и запись проверяет набор базы
// supabase/tests/platform_case_tags.sql.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import {
  ADMISSIONS_BOARD_FACTS_MAX,
  CASE_TAG_NAME_MAX,
  caseTagWriteMessage,
  cleanCaseTagName,
  parseAdmissionsBoardFacts,
  parseCaseTagOptions,
  parseCaseTagWrite,
} from "../src/lib/case-tags-contract.ts";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const CASE = "cccccccc-0000-4000-8000-000000000003";

test("имя тега перед записью: пробелы убраны, пусто, длинно и управляющие знаки — нет", () => {
  assert.equal(cleanCaseTagName("  Agent A  "), "Agent A");
  assert.equal(cleanCaseTagName("Chi   Vision"), "Chi Vision");
  assert.equal(cleanCaseTagName("Китай"), "Китай");
  for (const bad of ["", "   ", null, undefined, 42, "A\u0007", "x".repeat(CASE_TAG_NAME_MAX + 1)]) assert.equal(cleanCaseTagName(bad), null, String(bad));
  assert.equal(cleanCaseTagName("x".repeat(CASE_TAG_NAME_MAX)), "x".repeat(CASE_TAG_NAME_MAX));
  assert.equal(ADMISSIONS_BOARD_FACTS_MAX, 400, "как предел доски и функции базы");
});

test("список тегов и сведения доски читаются терпимо: лишние ключи и испорченные элементы пропускаются", () => {
  assert.deepEqual(parseCaseTagOptions({ schemaVersion: 2, tags: [
    { id: A, name: "Agent A", cases: 35, extra: true },
    { id: "not-a-uuid", name: "BAD" },
    { id: B, name: "  Agent B ", cases: -1 },
    { id: B, name: "" },
  ] }), [{ id: A, name: "Agent A", cases: 35 }, { id: B, name: "Agent B", cases: 0 }]);
  for (const bad of [null, [], {}, { tags: "x" }]) assert.deepEqual(parseCaseTagOptions(bad), []);

  const facts = parseAdmissionsBoardFacts({ rows: [
    { student_case_id: CASE.toUpperCase(), tags: [{ id: A, name: "Agent A" }, { id: "x", name: "?" }], open_tasks: 2, cabinet: "signed_in", more: 1 },
    { student_case_id: A, tags: null, open_tasks: "3", cabinet: "maybe" },
    { student_case_id: "bad" },
  ] });
  assert.deepEqual([...facts.keys()], [CASE, A]);
  assert.deepEqual(facts.get(CASE), { studentCaseId: CASE, tags: [{ id: A, name: "Agent A" }], openTasks: 2, cabinet: "signed_in" });
  assert.deepEqual(facts.get(A), { studentCaseId: A, tags: [], openTasks: 0, cabinet: null }, "незнакомое значение — нет сведений, а не выдумка");
  assert.equal(parseAdmissionsBoardFacts(null).size, 0);

  assert.deepEqual(parseCaseTagWrite({ changed: true, tag_id: A, tag_name: "Agent A", tag_created: true, replayed: false }),
    { changed: true, tag: { id: A, name: "Agent A" } });
  assert.equal(parseCaseTagWrite({ changed: "yes", tag_id: A, tag_name: "Agent A" }), null);
  assert.equal(caseTagWriteMessage("saved"), null);
  assert.match(caseTagWriteMessage("forbidden") ?? "", /Нет права/u);
});

/** Компонент целиком (TypeScript → CommonJS), серверные действия и браузерные части подменены по имени файла. */
function loadComponent(stubs) {
  const cache = new Map();
  const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((file) => existsSync(new URL(`../${file}`, import.meta.url)));
  function load(path) {
    if (path in stubs) return stubs[path];
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    new Function("require", "module", "exports", code)((id) => {
      if (id === "server-only") return {};
      const file = id.startsWith("@/") ? resolveFile(join("src", id.slice(2))) : id.startsWith(".") ? resolveFile(join(dirname(path), id)) : null;
      if (file) return load(file);
      if (id.startsWith("@/") || id.startsWith(".")) assert.fail(`${path}: ${id}`);
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load("src/components/staff/profile/CaseTags.tsx");
}

test("«Теги» в «Сведениях» дела: чипы с именами; «Изменить» — только у того, кто может менять; без тегов — «Нет»", () => {
  const actions = { __esModule: true, addCaseTagAction: async (state) => state, removeCaseTagAction: async (state) => state };
  const { CaseTags } = loadComponent({ "src/lib/case-tags-actions.ts": actions });
  const options = [{ id: A, name: "Agent A", cases: 35 }, { id: B, name: "Agent B", cases: 28 }];
  const render = (input) => renderToStaticMarkup(createElement(CaseTags, { input: { studentCaseId: CASE, options, ...input }, requestIds: { add: A, remove: B } }));
  const readOnly = render({ tags: [{ id: A, name: "Agent A" }], canEdit: false });
  assert.match(readOnly, /data-testid="v3-case-tags"[\s\S]*Agent A/u);
  assert.doesNotMatch(readOnly, /Agent B|v3-case-tags-edit/u, "без права — только теги дела, без списка и без «Изменить»");
  const editable = render({ tags: [{ id: A, name: "Agent A" }], canEdit: true });
  assert.match(editable, /data-testid="v3-case-tags-edit"[^>]*>Изменить</u);
  assert.match(render({ tags: [], canEdit: false }), />Нет</u);
});
