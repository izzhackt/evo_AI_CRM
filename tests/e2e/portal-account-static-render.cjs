"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Карточка студента внизу рейла (`RailFooter`) и шапка «Профиля» (`ProfileHero`) — НАСТОЯЩИЕ компоненты портала на
 * выдуманном имени, в отдельном node-процессе (тестовый прогон грузит React с условием react-server, а здесь нужен
 * обычный SSR). Печатает JSON `{ rail, hero }` с разметкой. Читает tests/v3-student-portal-ui.test.mjs.
 *
 *   node tests/e2e/portal-account-static-render.cjs
 */

const Module = require("node:module");
const { existsSync, readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const ts = require("typescript");

const ROOT = resolve(__dirname, "../..");
const compile = (source) => ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, filename) => module._compile(compile(readFileSync(filename, "utf8")), filename);
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, ...rest) {
  if (request === "server-only") return originalResolve.call(this, join(ROOT, "node_modules/server-only/empty.js"), ...rest);
  if (typeof request === "string" && request.startsWith("@/")) {
    const base = join(ROOT, "src", request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) if (existsSync(candidate)) return originalResolve.call(this, candidate, ...rest);
  }
  return originalResolve.call(this, request, ...rest);
};

const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { RailFooter } = require(join(ROOT, "src/components/portal/RailFooter.tsx"));
const { ProfileHero } = require(join(ROOT, "src/components/portal/profile/ProfileHero.tsx"));

const noop = () => {};
const router = { back: noop, forward: noop, refresh: noop, hmrRefresh: noop, push: noop, replace: noop, prefetch: noop };
const render = (node) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, node));
const NAME = "Айбек Синтетический";

process.stdout.write(JSON.stringify({
  name: NAME,
  rail: render(createElement(RailFooter, { displayName: NAME, studyCountry: "Малайзия", locale: "ru", theme: "light", current: false })),
  hero: render(createElement(ProfileHero, { displayName: NAME, chips: ["Малайзия"], action: null, footer: null })),
}));
