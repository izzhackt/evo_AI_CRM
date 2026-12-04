import assert from "node:assert/strict";
import test from "node:test";

import { parseUploadReceipt } from "../src/lib/portal/upload-receipt.ts";
import { UPLOAD_MAX_BYTES } from "../src/lib/portal/upload-limits.ts";

// Квитанция загрузки `201 {document:{...}}`: один разборщик веба и приложения.
const SLOT = "44444444-4444-4444-8444-444444444444";
const VERSION = "55555555-5555-4555-8555-555555555555";
const receipt = (over = {}) => ({
  document: {
    documentSlotId: SLOT, documentVersionId: VERSION, versionNumber: 2, originalFilename: "passport.pdf",
    declaredMimeType: "application/pdf", byteSize: 1000, ...over,
  },
});
const expected = { documentSlotId: SLOT, documentVersionId: VERSION, versionNumber: 2, originalFilename: "passport.pdf" };

test("a stored upload's receipt parses for its own slot", () => {
  assert.deepEqual(parseUploadReceipt(receipt(), SLOT), expected);
  assert.deepEqual(parseUploadReceipt(receipt({ byteSize: UPLOAD_MAX_BYTES }), SLOT), expected);
});

// Правило 3 CLAUDE.md: новое поле ответа не превращает сохранённый файл в
// ошибку (иначе студент загрузил бы его второй раз).
test("unknown extra keys in the receipt parse to the same result", () => {
  assert.deepEqual(parseUploadReceipt({ ...receipt({ scanState: "pending" }), requestId: "r" }, SLOT), expected);
});

test("missing keys and wrong values are still refused", () => {
  const { byteSize: _size, ...withoutSize } = receipt().document;
  for (const [label, value] of [
    ["null", null],
    ["no document", {}],
    ["document is an array", { document: [] }],
    ["missing byteSize", { document: withoutSize }],
    ["another slot", receipt({ documentSlotId: VERSION })],
    ["nil version id", receipt({ documentVersionId: "00000000-0000-0000-0000-000000000000" })],
    ["not a uuid", receipt({ documentVersionId: "x" })],
    ["version 0", receipt({ versionNumber: 0 })],
    ["fractional version", receipt({ versionNumber: 1.5 })],
    ["empty filename", receipt({ originalFilename: "" })],
    ["long filename", receipt({ originalFilename: "a".repeat(256) })],
    ["gif", receipt({ declaredMimeType: "image/gif" })],
    ["empty file", receipt({ byteSize: 0 })],
    ["too large", receipt({ byteSize: UPLOAD_MAX_BYTES + 1 })],
  ]) {
    assert.equal(parseUploadReceipt(value, SLOT), null, label);
  }
});
