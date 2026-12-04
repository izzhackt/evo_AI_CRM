import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// «Кабинет студента», срез 3 (решение владельца 03.12.2026: письма-приглашения по почте и всё вокруг них убрать):
// код, которым сотрудник отправлял приглашение, и его слова удалены целиком. Тест не даёт им вернуться под прежними
// именами. Принимающая сторона (письмо у студента, `/auth/callback`, установка пароля) осталась и здесь не проверяется.

const root = fileURLToPath(new URL("..", import.meta.url));

/** Файлы, которых больше нет. */
const DELETED_FILES = [
  "src/components/staff/profile/StudentPortalAccessCard.tsx",
  "src/components/staff/profile/PrepareLeadCabinetAction.tsx",
  "src/lib/student-portal-provisioning-actions.ts",
  "src/lib/server/student-portal-provisioning-admin-store.ts",
  "src/lib/server/student-portal-provisioning-form.ts",
  "src/lib/server/student-portal-command-ids.ts",
  "src/lib/v3/portal-invite-email.ts",
  "src/lib/server/student-portal-invite-runtime.ts",
  "src/lib/server/student-portal-invite-reconciler.ts",
];

/** Имена удалённого кода: ни один файл в `src/` не должен их упоминать. */
const REMOVED_NAMES = [
  "StudentPortalAccessControls",
  "StudentPortalAccessCard",
  "manageStudentPortalAccessAction",
  "PrepareLeadCabinetAction",
  "prepareLeadCabinetAction",
  "portal-invite-email",
  "inviteEmailConfirmed",
  "inviteAddressVisible",
  "studentPortalInviteFailure",
  "readStudentCaseCabinetOrigin",
  "PlatformAccessCard",
  "student-portal-provisioning",
  "student-portal-command-ids",
  "student-portal-invite-runtime",
  "student-portal-invite-reconciler",
];

function filesUnder(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(path));
    else if (entry.isFile()) found.push(path);
  }
  return found.sort();
}

test("the deleted invitation files stay deleted", () => {
  assert.deepEqual(DELETED_FILES.filter((file) => existsSync(join(root, file))), []);
});

test("no file under src/ names the removed invitation code", () => {
  const files = filesUnder(join(root, "src"));
  assert.ok(files.length > 500, `the scan found only ${files.length} files`);
  const mentions = [];
  for (const file of files) {
    const bytes = readFileSync(file);
    if (bytes.includes(0)) continue; // двоичный файл (картинка): имён в нём нет
    const text = bytes.toString("utf8");
    for (const name of REMOVED_NAMES) {
      if (text.includes(name)) mentions.push(`${relative(root, file)}: ${name}`);
    }
  }
  assert.deepEqual(mentions, []);
});
