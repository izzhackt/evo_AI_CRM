// Загрузчик модулей проекта для тестов: TypeScript и TSX → CommonJS, с подменой выбранных модулей.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const file = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`]
  .find((candidate) => existsSync(new URL(`../../${candidate}`, import.meta.url)) && /\.tsx?$/.test(candidate));

/** Свой кэш на каждый набор подмен. */
export function loader(overrides) {
  const cache = new Map();
  return function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    new Function("require", "module", "exports", code)((id) => {
      if (id in overrides) return overrides[id];
      if (id.endsWith(".json") && /^(@\/|\.)/u.test(id)) return JSON.parse(read(id.startsWith("@/") ? join("src", id.slice(2)) : join(dirname(path), id)));
      if (id.startsWith("@/")) return load(file(join("src", id.slice(2))) ?? assert.fail(id));
      if (id.startsWith(".")) return load(file(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  };
}
