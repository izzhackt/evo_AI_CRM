import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";

// PORT-5d: «Документы» живут в Атласе (src/components/portal/admission/) —
// пути обновлены вместе с переносом, функциональные пины прежние.
const controls = await readFile(
  new URL("../src/components/portal/admission/PortalDocumentControls.tsx", import.meta.url),
  "utf8",
);
const documents = await readFile(
  new URL("../src/components/portal/admission/DocumentsView.tsx", import.meta.url),
  "utf8",
);

test("Student document controls use the single private Portal API surface", () => {
  assert.match(controls, /^"use client";/u);
  assert.match(
    controls,
    /`\/api\/portal\/document-slots\/\$\{encodeURIComponent\(documentSlotId\)\}\/versions`/u,
  );
  assert.match(
    controls,
    /`\/api\/portal\/document-versions\/\$\{encodeURIComponent\(documentVersionId\)\}\/download`/u,
  );
  assert.match(controls, /xhr\.open\(\s*"POST",/u);
  assert.match(controls, /response\.status !== 201/u);
  assert.match(controls, /parseUploadReceipt\(payload, documentSlotId\)/u);
  assert.match(controls, /formRef\.current\?\.reset\(\)/u);
  assert.match(controls, /router\.refresh\(\)/u);
  assert.doesNotMatch(controls, /request_id|requestId/u);
  assert.doesNotMatch(controls, /service_role|SUPABASE|createClient/u);
});

test("Student upload posts through XMLHttpRequest so upload progress is a real percentage", () => {
  assert.match(controls, /new XMLHttpRequest\(\)/u);
  assert.match(controls, /xhr\.upload\.onprogress = /u);
  assert.match(controls, /event\.lengthComputable/u);
  assert.match(
    controls,
    /Math\.round\(\(event\.loaded \/ event\.total\) \* 100\)/u,
  );
  assert.match(controls, /setRequestHeader\("Idempotency-Key", idempotencyKey\)/u);
  // Four states: choosing (idle) -> uploading n% -> confirming -> receipt.
  assert.match(controls, /status: "idle"/u);
  assert.match(controls, /status: "uploading"; progress: number/u);
  assert.match(controls, /status: "confirming"/u);
  assert.match(controls, /status: "success"; message: string/u);
  assert.doesNotMatch(controls, /await fetch\(/u);
});

test("Student upload is file-only, bounded and exposes accessible outcome state", () => {
  assert.match(controls, /name="file"/u);
  assert.match(controls, /accept=\{STUDENT_DOCUMENT_ACCEPT\}/u);
  // PORT-6a: подсказка о лимите — ключ admission.uploadHint (RU байт-в-байт
  // прежний, KY несёт тот же лимит 25 МБ).
  assert.match(controls, /strings\.uploadHint/u);
  for (const locale of ["ru", "ky"]) {
    assert.match(PORTAL_DICTIONARIES.admission[locale].uploadHint, /25 МБ/u);
    assert.match(PORTAL_DICTIONARIES.admission[locale].uploadHint, /Word/u, "Word .docx is accepted since 447");
  }
  assert.match(controls, /Array\.from\(formData\.keys\(\)\)/u);
  assert.match(controls, /key !== "file"/u);
  assert.match(controls, /disabled=\{pending\}/u);
  assert.match(controls, /aria-disabled=\{pending\}/u);
  assert.match(controls, /aria-live="polite"/u);
  assert.match(controls, /role=\{state\.status === "error" \? "alert" : "status"\}/u);
});

test("Student upload reuses a hidden browser idempotency key until success or file change", () => {
  assert.match(
    controls,
    /const uploadIdempotencyKeyRef = useRef<string \| null>\(null\);/u,
  );
  assert.match(
    controls,
    /uploadIdempotencyKeyRef\.current \?\? crypto\.randomUUID\(\)/u,
  );
  assert.match(controls, /uploadIdempotencyKeyRef\.current = idempotencyKey;/u);
  assert.match(controls, /setRequestHeader\("Idempotency-Key", idempotencyKey\)/u);

  const uploadBody = controls.slice(
    controls.indexOf("  async function upload"),
    controls.indexOf("\n  return ("),
  );
  const confirmedReceipt = uploadBody.indexOf("      uploadIdempotencyKeyRef.current = null;");
  assert.notEqual(confirmedReceipt, -1);
  assert.doesNotMatch(
    uploadBody.slice(0, confirmedReceipt),
    /uploadIdempotencyKeyRef\.current = null/u,
  );
  assert.match(
    uploadBody.slice(confirmedReceipt),
    /uploadIdempotencyKeyRef\.current = null;\s+formRef\.current\?\.reset\(\)/u,
  );
  assert.match(
    controls,
    // 03.11.2026: смена файла по-прежнему сбрасывает ключ и состояние первым делом;
    // дальше — только вид (имя выбранного файла в поле-приёмнике).
    /onChange=\{\(event\) => \{\s+uploadIdempotencyKeyRef\.current = null;\s+setState\(\{ status: "idle" \}\);\s+setChosen\(event\.currentTarget\.files\?\.\[0\]\?\.name \?\? null\);/u,
  );
  assert.doesNotMatch(controls, /console\.(?:debug|info|log|warn|error)/u);
});

test("Documents view renders one slot and binds controls to its current version", () => {
  assert.match(documents, /\{documents\.map\(\(document\) =>/u);
  assert.match(
    documents,
    /id=\{`document-\$\{document\.documentSlotId\}`\}/u,
  );
  assert.doesNotMatch(documents, /selectCurrentPortalDocuments|BigInt\(/u);
  assert.match(documents, /<PortalDocumentControls/u);
  assert.match(documents, /documentSlotId=\{document\.documentSlotId\}/u);
  assert.match(documents, /documentVersionId=\{document\.documentVersionId\}/u);
  assert.match(documents, /allowUpload=\{document\.status !== "approved"\}/u);
});
