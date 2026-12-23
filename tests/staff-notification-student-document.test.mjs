import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decodeStaffNotifications } from "../src/lib/platform-staff-notifications-contract.ts";

// 456 (23.12.2026): студент загрузил документ или написал в чат — это видно в колокольчике всех «по делу».
const A = "11111111-1111-4111-8111-111111111111";
const CASE = "22222222-2222-4222-8222-222222222222";
const row = { id: A, kind: "student_document", created_at: "2026-12-23T09:00:00+00:00", read_at: null, student_case_id: CASE,
  actor_display_name: "Айгерим Т.", subject_title: "Паспорт", student_display_name: "Айгерим Т." };
const migration = readFileSync(new URL("../supabase/migrations/456_platform_student_activity_staff_notifications.sql", import.meta.url), "utf8");

test("a document the student uploaded reaches the bell with the item name and opens the case documents", () => {
  const item = decodeStaffNotifications({ unread_count: "1", items: [row] }).items[0];
  assert.equal(item.kind, "student_document");
  assert.equal(item.subjectTitle, "Паспорт");
  assert.equal(item.href, `/profile?case=${CASE}&tab=documents`);
});

test("a student document notification without its case is refused", () => {
  assert.throws(() => decodeStaffNotifications({ unread_count: "1", items: [{ ...row, student_case_id: null }] }));
});

test("the bell says who uploaded what", () => {
  const source = readFileSync(new URL("../src/components/staff/StaffNotifications.tsx", import.meta.url), "utf8");
  assert.match(source, /case "student_document": \{[\s\S]*Студент загрузил «\$\{item\.subjectTitle\}»/u);
});

test("456 notifies the curator and the direction staff, never the author, and only for the student's own upload", () => {
  assert.match(migration, /a\.scope_kind = 'direction' AND c\.admissions_direction IS NOT NULL AND a\.scope_key = c\.admissions_direction/u);
  assert.match(migration, /candidate\.membership_id IS DISTINCT FROM p_author/u);
  assert.match(migration, /c\.student_membership_id = NEW\.submitted_by_membership_id/u);
  // Строка версии создаётся при начале загрузки: уведомлять можно только о принятом файле.
  assert.match(migration, /AFTER UPDATE OF integrity_status, malware_status ON platform\.document_versions[\s\S]*?NEW\.integrity_status = 'verified' AND NEW\.malware_status = 'clean'/u);
  assert.doesNotMatch(migration, /AFTER INSERT ON platform\.document_versions/u);
  // Сообщение студента — всем «по делу»; сообщение сотрудника — только куратору, как прежде.
  assert.match(migration, /IF student_id IS NOT NULL AND NEW\.author_membership_id = student_id THEN[\s\S]*case_attention_recipients/u);
  assert.match(migration, /a456_already_applied/u);
});
