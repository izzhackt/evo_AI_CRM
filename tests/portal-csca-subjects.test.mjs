import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { CSCA_SUBJECTS, cscaSubjectFromValue, cscaSubjectOfKey, cscaTrack, parseCscaSubjects } from "../src/lib/portal/csca.ts";
import { CSCA_TEXTBOOKS, cscaTextbooks } from "../src/lib/portal/csca-credits.ts";
import { cscaHomeHref, cscaTargetHref } from "../src/lib/portal/csca-path.ts";
import { cscaEvoStatus } from "../src/lib/portal/csca-overview.ts";
import { getPortalStrings } from "../src/lib/portal/i18n.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("subjects come from the server list in picker order; unknown tracks are ignored, a broken answer is refused", () => {
  assert.deepEqual(parseCscaSubjects({ tracks: ["csca-math"] }), ["math"]);
  assert.deepEqual(parseCscaSubjects({ tracks: ["csca-chemistry", "csca-biology", "csca-math", "csca-physics"] }),
    ["math", "physics", "chemistry"]);
  assert.deepEqual(parseCscaSubjects({ tracks: [] }), []);
  assert.throws(() => parseCscaSubjects({ tracks: "csca-math" }));
  assert.throws(() => parseCscaSubjects([]));
});

test("an address segment and an item key name their subject; anything else does not", () => {
  for (const subject of CSCA_SUBJECTS) {
    assert.equal(cscaSubjectFromValue(subject), subject);
    assert.equal(cscaSubjectOfKey(`${cscaTrack(subject)}-topic-004`), subject);
  }
  assert.equal(cscaSubjectFromValue("biology"), null);
  assert.equal(cscaSubjectFromValue(undefined), null);
  assert.equal(cscaSubjectOfKey("csca-biology-cells-001"), null);
  assert.equal(cscaSubjectOfKey("english-a1-001"), null);
});

test("links of the path stay inside the chosen subject; mathematics keeps its old addresses", () => {
  const lessonId = "6a568c67-44e7-56dd-8ba5-c1b77305daba";
  assert.equal(cscaTargetHref({ kind: "lesson", lessonId }), `/portal/csca/math/lesson/${lessonId}`);
  assert.equal(cscaTargetHref({ kind: "test", formId: lessonId }, "physics"), `/portal/csca/physics/test/${lessonId}`);
  assert.equal(cscaTargetHref({ kind: "review" }, "chemistry"), "/portal/csca/chemistry/review");
  assert.equal(cscaHomeHref("physics"), "/portal/csca?subject=physics");
});

test("textbook credits follow the open subjects", () => {
  assert.deepEqual(cscaTextbooks(["math"]), []);
  assert.deepEqual(cscaTextbooks(["math", "physics", "chemistry"]), [CSCA_TEXTBOOKS.physics, CSCA_TEXTBOOKS.chemistry]);
});

test("an opened subject shows as prepared in the exam overview; a closed one keeps its own status", () => {
  const physics = { key: "physics", evo: "later" };
  assert.equal(cscaEvoStatus(physics, ["math"]), "later");
  assert.equal(cscaEvoStatus(physics, ["math", "physics"]), "available");
  assert.equal(cscaEvoStatus({ key: "humanities", evo: "none" }, ["math", "physics"]), "none");
});

// Настоящий `requireCscaSubject`: подменены только `server-only`, `next/navigation` и чтение открытых предметов.
const STUBS = {
  "next/navigation": `exports.redirect = () => { throw new Error("redirect"); }; exports.notFound = () => { throw new Error("NOT_FOUND"); };`,
  "student-portal-guards": `exports.requireStudentPortalActor = async () => ({});`,
  "country-choice-source": `exports.readStudentCountryChoice = async () => ({ country: "CN", source: "saved" });`,
  "csca-source": `exports.readCscaSubjects = async () => { globalThis.__subjects.reads += 1; return globalThis.__subjects.open; };`,
};

async function loadAccess() {
  const dir = mkdtempSync(join(tmpdir(), "csca-subject-"));
  try {
    writeFileSync(join(dir, "entry.ts"), `export { requireCscaSubject } from ${JSON.stringify(`${ROOT}src/lib/portal/csca-access.ts`)};`);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: `${ROOT}tsconfig.json`,
      absWorkingDir: ROOT, nodePaths: [`${ROOT}node_modules`], logLevel: "silent",
      plugins: [{
        name: "csca-subject-test",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          b.onResolve({ filter: /^(next\/navigation|(\.\.?\/)+student-portal-guards|\.\/country-choice-source|\.\/csca-source)$/ }, (args) => ({ path: args.path.split("/").pop(), namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path === "navigation" ? "next/navigation" : args.path], loader: "js" }));
        },
      }],
    });
    return createRequire(`${ROOT}package.json`)(outfile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a subject page opens only for an open subject; mathematics needs no extra read", async () => {
  const { requireCscaSubject } = await loadAccess();

  globalThis.__subjects = { reads: 0, open: ["math"] };
  assert.deepEqual(await requireCscaSubject("math"), { subject: "math", checked: true });
  assert.equal(globalThis.__subjects.reads, 0);
  await assert.rejects(requireCscaSubject("physics"), /NOT_FOUND/u, "closed subject");
  await assert.rejects(requireCscaSubject("biology"), /NOT_FOUND/u, "unknown subject");

  globalThis.__subjects = { reads: 0, open: ["math", "physics"] };
  assert.deepEqual(await requireCscaSubject("physics"), { subject: "physics", checked: true });
  await assert.rejects(requireCscaSubject("chemistry"), /NOT_FOUND/u);

  // Список не прочитался: это не «закрыт», 404 нет; математика и неизвестный предмет как были.
  globalThis.__subjects = { reads: 0, open: null };
  assert.deepEqual(await requireCscaSubject("physics"), { subject: "physics", checked: false });
  assert.deepEqual(await requireCscaSubject("math"), { subject: "math", checked: true });
  await assert.rejects(requireCscaSubject("biology"), /NOT_FOUND/u);
  delete globalThis.__subjects;
});

// Настоящие четыре страницы предмета и настоящий `requireCscaSubject`: подменены чтения базы и крупные блоки экрана.
const PAGE_STUBS = {
  "server-only": "",
  "next/navigation": STUBS["next/navigation"],
  "next/link": `const React = require("react"); module.exports = (props) => React.createElement("a", { href: props.href }, props.children);`,
  "@/lib/i18n": `exports.getLocale = async () => "ru";`,
  "student-portal-guards": STUBS["student-portal-guards"],
  "country-choice-source": STUBS["country-choice-source"],
  "csca-source": `exports.CscaSourceError = class extends Error {};
    exports.readCscaSubjects = async () => globalThis.__subjects.open;
    for (const name of ["readCscaHome", "readCscaProgress", "readCscaReview", "readCscaLesson", "readCscaModuleLessons", "readCscaTestAttempt"]) {
      exports[name] = async () => globalThis.__subjects.data[name];
    }`,
  "@/components/portal/csca/TimedTestRunner": `exports.TimedTestRunner = () => "TEST_RUNNER";`,
  "@/components/portal/csca/ReviewRunner": `exports.ReviewRunner = () => "REVIEW_RUNNER";`,
  "@/components/portal/csca/ItemRunner": `exports.ItemRunner = () => "ITEM_RUNNER";`,
  "@/components/portal/csca/MathText": `exports.MathText = () => null;`,
  "@/components/portal/csca/TheoryBlocks": `exports.TheoryBlocks = () => null; exports.theoryBlockId = () => ""; exports.theoryBlockLabel = () => "";`,
  "@/components/portal/csca/StateChip": `exports.StateChip = () => null; exports.TopicStrip = () => null;`,
  "@/components/portal/home/HomeParts": `exports.EmptyIcon = () => null;`,
};

const PAGES = {
  lesson: "[subject]/lesson/[lessonId]/page.tsx",
  progress: "[subject]/progress/page.tsx",
  review: "[subject]/review/page.tsx",
  test: "[subject]/test/[formId]/page.tsx",
};

async function loadPages() {
  const dir = mkdtempSync(join(tmpdir(), "csca-pages-"));
  try {
    // Отрисовка тоже внутри сборки: тест запускается и с `--conditions=react-server`, где react-dom/server недоступен.
    writeFileSync(join(dir, "entry.ts"), [
      `export { renderToStaticMarkup as render } from "react-dom/server";`,
      ...Object.entries(PAGES)
        .map(([name, page]) => `export { default as ${name} } from ${JSON.stringify(`${ROOT}src/app/(portal)/portal/csca/${page}`)};`),
    ].join("\n"));
    const outfile = join(dir, "out.cjs");
    const key = (path) => path in PAGE_STUBS ? path : ["student-portal-guards", "country-choice-source", "csca-source"].find((name) => path.endsWith(`/${name}`));
    await build({
      entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      tsconfig: `${ROOT}tsconfig.json`, absWorkingDir: ROOT, nodePaths: [`${ROOT}node_modules`], logLevel: "silent",
      plugins: [{
        name: "csca-page-test",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => {
            const path = key(args.path);
            return path === undefined ? undefined : { path, namespace: "stub" };
          });
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: PAGE_STUBS[args.path], loader: "js", resolveDir: ROOT }));
        },
      }],
    });
    return createRequire(`${ROOT}package.json`)(outfile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FORM = "6a568c67-44e7-56dd-8ba5-c1b77305daba";
const show = async (pages, name, open, data = {}) => {
  globalThis.__subjects = { open, data };
  const element = await pages[name]({ params: Promise.resolve({ subject: "physics", formId: FORM, lessonId: FORM }), searchParams: Promise.resolve({}) });
  return pages.render(element);
};

test("on a failed read of the open subjects every physics page says it could not load, not «not found»", async () => {
  const pages = await loadPages();
  const unavailable = getPortalStrings("csca", "ru").unavailable;
  const home = {
    topics: [], lessons: [], modules: [],
    tests: [{ formId: FORM, formKey: "mock", kind: "mock", metadata: { title_ru: "Пробный", title_ky: "Сынам" }, durationSeconds: 60, allowEarlyFinish: false, itemsTotal: 1, draft: null }],
  };
  const data = { readCscaHome: home, readCscaProgress: {}, readCscaReview: {}, readCscaLesson: {}, readCscaModuleLessons: [] };

  for (const name of Object.keys(PAGES)) {
    const html = await show(pages, name, null, data);
    assert.ok(html.includes(unavailable), `${name}: says it could not load`);
    assert.doesNotMatch(html, /_RUNNER/u, name);
    await assert.rejects(show(pages, name, ["math"], data), /NOT_FOUND/u, `${name}: a closed subject is still not found`);
  }
  assert.match(await show(pages, "test", ["math", "physics"], data), /TEST_RUNNER/u, "an open subject shows the test");
  delete globalThis.__subjects;
});

test("the open subjects read answers null on a failed or unreadable answer, never «mathematics only»", async () => {
  const dir = mkdtempSync(join(tmpdir(), "csca-source-"));
  try {
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [`${ROOT}src/lib/portal/csca-source.ts`], outfile, bundle: true, platform: "node", format: "cjs",
      tsconfig: `${ROOT}tsconfig.json`, absWorkingDir: ROOT, nodePaths: [`${ROOT}node_modules`], logLevel: "silent",
      plugins: [{
        name: "csca-source-test",
        setup(b) {
          b.onResolve({ filter: /^server-only$|\/supabase\/server$/ }, (args) => ({ path: args.path.split("/").pop(), namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: args.path === "server" ? `exports.createSupabaseServerClient = async () => ({ schema: () => ({ rpc: async () => globalThis.__rpc }) });` : "",
            loader: "js",
          }));
        },
      }],
    });
    const { readCscaSubjects } = createRequire(`${ROOT}package.json`)(outfile);
    globalThis.__rpc = { data: { tracks: ["csca-math", "csca-physics"] }, error: null };
    assert.deepEqual(await readCscaSubjects(), ["math", "physics"]);
    globalThis.__rpc = { data: null, error: { code: "57014", message: "canceling statement" } };
    assert.equal(await readCscaSubjects(), null);
    globalThis.__rpc = { data: { tracks: "csca-math" }, error: null };
    assert.equal(await readCscaSubjects(), null);
    delete globalThis.__rpc;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
