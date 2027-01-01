import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** Модули пишут импорты через `@/` (как весь код): собираем их esbuild с путями tsconfig; пакеты остаются внешними. */
async function load(entries, { stubFileManager = false } = {}) {
  const base = root("node_modules/.cache");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "knowledge-student-files-"));
  try {
    writeFileSync(join(dir, "entry.ts"), entries.map((entry, index) => `export * as m${index} from ${JSON.stringify(root(entry))};`).join("\n"));
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: root("tsconfig.json"),
      absWorkingDir: root(""), nodePaths: [root("node_modules")], packages: "external", logLevel: "silent",
      alias: { "server-only": root("tests/helpers/empty-module.cjs") },
      plugins: stubFileManager ? [{ name: "file-manager-stub", setup: (b) => b.onResolve({ filter: /\/FileManager$/ }, () => ({ path: root("tests/helpers/file-manager-stub.cjs") })) }] : [],
    });
    return createRequire(root("package.json"))(outfile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Модель таблицы тянет клиентский `FileManager` (React): ей нужны от него только корень и вложенность — подставляем заглушку.
const { filesModel, folderAddress, folderFromAddress } = (await load(["src/components/staff/knowledge/next/files-model.ts"], { stubFileManager: true })).m0;
const { readKnowledgeCaseDocuments } = (await load(["src/lib/v3/knowledge-source.ts"])).m0;

const CASE_ID = "30000000-0000-4000-8000-000000000003";
const actor = { organizationId: "10000000-0000-4000-8000-000000000001" };

function version(id, over = {}) {
  return {
    documentVersionId: id,
    originalFilename: `${id}.pdf`,
    byteSize: 2048,
    storageFinalized: true,
    finalizedAt: "2026-12-03T10:00:00.000Z",
    downloadReady: true,
    ...over,
  };
}

function slot(id, currentVersionId, versions, requirementLabel = `Пункт ${id}`) {
  return { documentSlotId: id, requirementLabel, currentVersionId, versions };
}

test("student folder reads current finalized versions of one case, not the whole queue", async () => {
  const asked = [];
  const documents = await readKnowledgeCaseDocuments(actor, CASE_ID, async (_actor, caseId) => {
    asked.push(caseId);
    return {
      slots: [
        // Текущая версия — вторая; старая версия в список не попадает.
        slot("s1", "v2", [version("v1"), version("v2")], "Паспорт"),
        slot("s2", null, []),
        slot("s3", "v3", [version("v3", { storageFinalized: false })]),
        slot("s4", "v4", [version("v4", { downloadReady: false })]),
      ],
      removedSlots: [slot("s5", "v5", [version("v5")])],
    };
  });
  assert.deepEqual(asked, [CASE_ID]);
  assert.deepEqual(documents.map((item) => item.versionId), ["v2", "v4"]);
  // Имя файла само по себе не говорит, что это: рядом пункт чек-листа.
  assert.deepEqual(documents.map((item) => item.name), ["Паспорт · v2.pdf", "Пункт s4 · v4.pdf"]);
  assert.equal(documents[0].caseId, CASE_ID);
  assert.equal(documents[0].size, "2 КБ");
  assert.equal(documents[0].downloadReady, true);
  assert.equal(documents[1].downloadReady, false);
});

test("a failed read is not turned into an empty folder", async () => {
  await assert.rejects(readKnowledgeCaseDocuments(actor, CASE_ID, async () => { throw new Error("rls"); }));
});

const students = [
  { id: "student-a", name: "Айдана", parentId: "students", kind: "student" },
  { id: "student-b", name: "Бекзат", parentId: "students", kind: "student" },
];
const folders = [{ id: "students", name: "Студенты", parentId: null, kind: "students" }, ...students];

test("student folders never claim a record count before they are opened", () => {
  const model = filesModel(folders, [], "students", "");
  assert.equal(model.entries.length, 2);
  assert.ok(model.entries.every((entry) => entry.kind === "folder" && entry.count === null));
});

test("search finds a student folder by name and files of loaded folders", () => {
  const file = { id: "f1", folderId: "student-a", name: "Паспорт.pdf", kind: "student", currentVersionId: "v1", downloadHref: "/x" };
  const byFolder = filesModel(folders, [file], null, "Бекзат");
  assert.deepEqual(byFolder.entries.map((entry) => entry.name), ["Бекзат"]);
  const byFile = filesModel(folders, [file], null, "Паспорт");
  assert.deepEqual(byFile.entries.map((entry) => entry.name), ["Паспорт.pdf"]);
});

test("the open folder is kept in the address, by id only, beside the other parameters", () => {
  const folders = [{ id: "company" }, { id: `student-${CASE_ID}` }];
  const page = { pathname: "/knowledge", search: "?section=documents" };
  const address = folderAddress(page, `student-${CASE_ID}`);
  assert.equal(address, `/knowledge?section=documents&documentFolder=student-${CASE_ID}`);
  assert.equal(folderFromAddress(folders, new URLSearchParams(address.split("?")[1])), `student-${CASE_ID}`, "a reload opens the same folder");
  assert.equal(folderAddress({ pathname: "/documents", search: "?documentFolder=company" }, null), "/documents", "the root has no parameter");
  assert.equal(folderAddress({ ...page, search: "?documentFolder=company" }, `student-${CASE_ID}`), `/knowledge?documentFolder=student-${CASE_ID}`);
  assert.equal(folderFromAddress(folders, new URLSearchParams("documentFolder=student-unknown")), null, "an unknown or closed folder opens the root");
  assert.equal(folderFromAddress(folders, new URLSearchParams("section=documents")), null);
});
