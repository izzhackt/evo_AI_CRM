import assert from "node:assert/strict";
import test from "node:test";
import { decodeStaffNotifications } from "../src/lib/platform-staff-notifications-contract.ts";
import { AI_AGENT_TOOLS } from "../src/lib/ai-agents/contract.ts";

const A = "11111111-1111-4111-8111-111111111111";
const base = { id: A, kind: "ai_notice", created_at: "2026-12-16T09:00:00+00:00", read_at: null };

test("an AI notice reaches the bell with its title and text and links to the role home, not to a task", () => {
  const page = decodeStaffNotifications({ unread_count: "1", items: [{ ...base, ai_title: "Неделя 50: сводка", ai_body: "Подробности в отчёте" }] });
  const item = page.items[0];
  assert.equal(item.kind, "ai_notice");
  assert.equal(item.aiTitle, "Неделя 50: сводка");
  assert.equal(item.aiBody, "Подробности в отчёте");
  assert.equal(item.href, "/");
});

test("an AI notice without a title or text is refused, and other kinds carry no AI text", () => {
  assert.throws(() => decodeStaffNotifications({ unread_count: "1", items: [{ ...base, ai_title: null, ai_body: "x" }] }));
  assert.throws(() => decodeStaffNotifications({ unread_count: "1", items: [{ ...base, ai_title: "x" }] }));
  const task = decodeStaffNotifications({ unread_count: "1", items: [{ id: A, kind: "task_assigned", created_at: base.created_at, read_at: null,
    staff_task_id: A, actor_display_name: null, subject_title: "Задача", ai_title: "лишнее", ai_body: "лишнее" }] }).items[0];
  assert.equal(task.aiTitle, null);
  assert.equal(task.aiBody, null);
});

test("the notify_staff tool tells the agent it sends a notification, not a task", () => {
  const tool = AI_AGENT_TOOLS.find((entry) => entry.name === "notify_staff");
  assert.ok(tool);
  assert.match(tool.description, /notification/i);
  assert.doesNotMatch(tool.description, /creates a high-priority task/i);
});
