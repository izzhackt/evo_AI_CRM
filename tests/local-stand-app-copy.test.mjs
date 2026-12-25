import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { filesImportedOutsideApp } from "../scripts/local-dev/stand-app-files.mjs";

const put = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

test("the local stand takes every file that src imports from outside the copied folders", () => {
  const root = mkdtempSync(join(tmpdir(), "stand-copy-"));
  try {
    put(root, "src/lib/photos.ts", [
      'import manifest from "../../scripts/portal/photos.json" with { type: "json" };',
      'import { near } from "./near";',
      'import logo from "../../public/logo.svg";',
      'import pkg from "some-package";',
      'const helper = () => import("../../tools/helper");',
    ].join("\n"));
    put(root, "src/lib/near.ts", "export const near = 1;");
    put(root, "scripts/portal/photos.json", "{}");
    put(root, "public/logo.svg", "<svg/>");
    put(root, "tools/helper.ts", "export default 1;");
    put(root, "scripts/portal/unused.json", "{}");
    assert.deepEqual(filesImportedOutsideApp(root), ["scripts/portal/photos.json", "tools/helper.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
