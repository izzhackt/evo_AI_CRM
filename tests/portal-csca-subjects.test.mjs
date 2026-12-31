import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { CSCA_SUBJECTS, cscaSubjectFromValue, cscaSubjectOfKey, cscaTrack, parseCscaSubjects } from "../src/lib/portal/csca.ts";
import { CSCA_TEXTBOOKS, cscaTextbooks } from "../src/lib/portal/csca-credits.ts";
import { cscaHomeHref, cscaTargetHref } from "../src/lib/portal/csca-path.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const source = (path) => readFileSync(join(ROOT, path), "utf8");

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

test("textbook credits follow the open subjects and match the content's own source files", () => {
  assert.deepEqual(cscaTextbooks(["math"]), []);
  assert.deepEqual(cscaTextbooks(["math", "physics", "chemistry"]), [CSCA_TEXTBOOKS.physics, CSCA_TEXTBOOKS.chemistry]);
  for (const subject of ["physics", "chemistry"]) {
    const [book] = JSON.parse(source(`docs/design/portal/content/csca/${subject}/sources.json`)).sources;
    const credit = CSCA_TEXTBOOKS[subject];
    assert.equal(credit.title, book.title);
    assert.equal(credit.authors, book.authors.join(", "));
    assert.equal(credit.publisher, book.publisher);
    assert.equal(credit.licence, book.licence);
    assert.equal(credit.url, book.url);
  }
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
  assert.equal(await requireCscaSubject("math"), "math");
  assert.equal(globalThis.__subjects.reads, 0);
  await assert.rejects(requireCscaSubject("physics"), /NOT_FOUND/u, "closed subject");
  await assert.rejects(requireCscaSubject("biology"), /NOT_FOUND/u, "unknown subject");

  globalThis.__subjects = { reads: 0, open: ["math", "physics"] };
  assert.equal(await requireCscaSubject("physics"), "physics");
  await assert.rejects(requireCscaSubject("chemistry"), /NOT_FOUND/u);
  delete globalThis.__subjects;
});
