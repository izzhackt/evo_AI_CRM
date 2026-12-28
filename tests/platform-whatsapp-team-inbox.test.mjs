// «WhatsApp: отвечать могут все сотрудники» (решение владельца 06.10.2026, «нет, все могут»), сужено 28.12.2026: общая очередь —
// тем, кто ведёт продажи, куратору — чаты его студентов (492; в базе — supabase/tests/platform_curator_own_scope.sql).
// Узел-слой: меню и маршрут следуют праву communication.read.full,
// решения страницы WhatsApp, которые зависят только от актёра, и контракт миграции 261
// (самопроверяемая правка оценщика прав, одна добавочная строка контекста, только две
// permission-ключа и только очередь продаж). Что сотрудник видит и в какие диалоги
// отвечает, решает база: это доказывает настоящая цепочка Postgres,
// supabase/tests/platform_whatsapp_team_inbox.sql (scripts/test-runners/test-postgres-authorization.sh),
// а не этот файл.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { staffCan, staffCanAccessRoute, staffWorksSales } from "../src/lib/platform-access.ts";
import { inboxPresentationQueue, inboxReplyActor } from "../src/lib/v3/inbox-access.ts";
import { buildV3Navigation } from "../src/lib/v3/navigation.ts";
import { staffRoleKeys } from "./e2e/staff-role-templates.cjs";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const staff = (keys) => ({
  systemRole: "staff", presentationRole: null, platformAccessVersion: 1, assignments: [], permissionKeys: keys,
});
const preview = (role) => ({
  systemRole: "admin", presentationRole: role, platformAccessVersion: 1, assignments: [], permissionKeys: [],
});
const menu = (actor, href = "/main") => {
  const url = new URL(href, "https://team-inbox.test");
  const model = buildV3Navigation(actor, url.pathname, url.searchParams);
  const every = [...(model.home ? [model.home] : []), ...model.groups.flatMap((group) => group.links), ...model.sections, ...model.common];
  return {
    model,
    every,
    place: (id) => model.groups.find((group) => group.links.some((link) => link.id === id))?.id ?? null,
  };
};

// ---------------------------------------------------------------------------
// The menu: Inbox for every holder of communication.read.full, in the person's own department (28.12.2026)
// ---------------------------------------------------------------------------
for (const [role, department] of [["admissions", "admissions"], ["admissions-manager", "admissions"], ["sales", "sales"], ["sales-manager", "sales"]]) {
  test(`${role} (migration 173 bundle + common role): Inbox stands in their own department and its page opens`, () => {
    const keys = staffRoleKeys(role);
    assert.ok(keys.includes("communication.read.full") && keys.includes("communication.manual.send"), "the bundle holds both WhatsApp keys");
    const { every, place } = menu(staff(keys));
    assert.equal(place("inbox"), department, role);
    assert.deepEqual(every.find((link) => link.id === "inbox"), {
      id: "inbox", href: "/inbox", route: "/inbox", label: "Inbox",
    });
    assert.equal(every.filter((link) => link.id === "inbox").length, 1, "stands once");
    assert.equal(staffCanAccessRoute(staff(keys), "/inbox"), true);
    assert.equal(staffCan(staff(keys), "messaging.send"), true, "the send action's capability hint");
    // The page highlights its own item.
    assert.equal(menu(staff(keys), "/inbox?waiting=1").model.activeId, "inbox");
  });
}

test("admissions roles have no «Продажи» at all, by the menu and by the address; «Заявки» are the admin's only (28.12.2026)", () => {
  for (const role of ["admissions", "admissions-manager"]) {
    const actor = staff(staffRoleKeys(role));
    const { model, every } = menu(actor);
    assert.equal(model.groups.some((group) => group.id === "sales"), false, role);
    assert.deepEqual(every.filter((link) => ["pipeline", "sales-dynamics", "quick-replies", "requests", "finance"].includes(link.id)), [], role);
    for (const route of ["/pipeline", "/requests", "/quick-replies", "/finance", "/ai-agent"]) assert.equal(staffCanAccessRoute(actor, route), false, `${role}: ${route}`);
    // `lead.read` is what opens the lead of the curator's own student (the case card), so it stays.
    assert.equal(staffCan(actor, "sales.read"), true, role);
    assert.equal(staffWorksSales(actor), false, role);
  }
  for (const role of ["sales", "sales-manager"]) {
    const actor = staff(staffRoleKeys(role));
    assert.deepEqual(menu(actor).model.groups[0].links.map((link) => link.id), ["pipeline", "inbox", "quick-replies"], role);
    assert.equal(staffWorksSales(actor), true, role);
  }
});

test("who works in sales: leads or the sales report; the role preview follows its role", () => {
  for (const [label, actor, works] of [
    ["salesperson", staff(["lead.read", "lead.sales.workflow.manage"]), true],
    ["report reader", staff(["sales.register.read"]), true],
    ["a lead reader alone", staff(["lead.read"]), false],
    ["both departments", staff(["case.read.full", "lead.sales.workflow.manage"]), true],
    ["no rights", staff([]), false],
    ["admin", preview(null), true],
    ["preview of «Продажи»", preview("sales"), true],
    ["preview of «Сопровождение»", preview("admissions"), false],
  ]) assert.equal(staffWorksSales(actor), works, label);
  const both = staff(["case.read.full", "lead.read", "lead.sales.workflow.manage", "communication.read.full"]);
  assert.equal(menu(both).place("inbox"), "sales", "both departments: Inbox with the shared queue stands once, in «Продажи»");
  assert.equal(menu(both).every.filter((link) => link.id === "inbox").length, 1);
});

test("the menu still follows the permission: no communication.read.full, no WhatsApp item and no page", () => {
  const without = [
    ["sales common role alone", staffRoleKeys("sales-common")],
    ["admissions common role alone", staffRoleKeys("admissions-common")],
    ["case reader", ["case.read.full"]],
    ["manual send without read", ["communication.manual.send", "lead.sales.workflow.manage"]],
    ["team only", ["staff.task.read", "team.chat.general"]],
    ["no rights", []],
  ];
  for (const [label, keys] of without) {
    const { every } = menu(staff(keys));
    assert.equal(every.some((link) => link.id === "inbox"), false, label);
    assert.equal(staffCanAccessRoute(staff(keys), "/inbox"), false, `${label}: /inbox`);
  }
});

test("Student-private surfaces are not opened by the WhatsApp rule: «Переписка» and the case chat keep case.read.full", () => {
  const whatsappOnly = staff(["communication.read.full", "communication.manual.send"]);
  const { every } = menu(whatsappOnly);
  assert.equal(every.some((link) => link.id === "inbox"), true);
  assert.equal(every.some((link) => link.id === "messages"), false, "no «Переписка» without case.read.full");
  assert.equal(staffCanAccessRoute(whatsappOnly, "/messages"), false);
  assert.equal(staffCan(whatsappOnly, "admissions.read"), false);
  // The reverse stays too: the student chat reader gets no WhatsApp without the key.
  const caseReader = staff(["case.read.full", "profile.read.full"]);
  assert.equal(menu(caseReader).every.some((link) => link.id === "messages"), true);
  assert.equal(menu(caseReader).every.some((link) => link.id === "inbox"), false);
});

test("the Admin's role preview follows the role: Inbox stands in that role's department, the Admin keeps it in «Продажи»", () => {
  for (const [role, department] of [["admissions", "admissions"], ["sales", "sales"], [null, "sales"]]) {
    const { place } = menu(preview(role));
    assert.equal(place("inbox"), department, String(role));
  }
});

// ---------------------------------------------------------------------------
// The two page decisions that depend only on the actor
// ---------------------------------------------------------------------------
test("role preview queue: each role previews its own queue, the Admin sees every queue", () => {
  assert.equal(inboxPresentationQueue({ presentationRole: "sales" }), "sales");
  assert.equal(inboxPresentationQueue({ presentationRole: "admissions" }), "admissions", "28.12.2026: no sales chats in the admissions preview");
  assert.equal(inboxPresentationQueue({ presentationRole: "admin" }), undefined);
  assert.equal(inboxPresentationQueue({ presentationRole: null }), undefined);
});

test("who gets the composer: a WhatsApp sender answers, a reader reads only, a role preview never sends (06.10.2026)", () => {
  const withRoles = (keys) => ({ ...staff(keys), membershipId: "m", organizationId: "o" });
  assert.equal(inboxReplyActor(withRoles(["communication.read.full", "communication.manual.send"])), "allowed");
  assert.equal(inboxReplyActor(withRoles(["communication.read.full", "ai.draft.review"])), "no_permission");
  assert.equal(inboxReplyActor({ ...preview("sales"), membershipId: "m", organizationId: "o" }), "preview");
  assert.equal(inboxReplyActor({ systemRole: "admin", presentationRole: null, permissionKeys: [], assignments: [] }), "allowed");

  const adapter = source("src/lib/v3/inbox-source.ts");
  // The AI-draft readers are gone from the page (the chat replaced the
  // «Ответ и отправка» block); the transcript, the command context and the
  // chat state are always read.
  assert.doesNotMatch(adapter, /readStaffGeminiProposal|listStaffGeminiProposalReviews|inboxReadsGeminiDrafts/u);
  assert.match(adapter, /getPlatformWhatsAppChatState\(actor, thread\.conversation\.id\)/u);
  assert.match(adapter, /const who = inboxReplyActor\(actor\);/u);
});

// ---------------------------------------------------------------------------
// Migration 261: a self-verifying, additive patch of the evaluator
// ---------------------------------------------------------------------------
const MIGRATION = "supabase/migrations/261_platform_whatsapp_team_inbox.sql";

/** The body of platform_private.staff_access_evaluate as migration 155 installs it. */
function evaluatorBodyOf155() {
  const sql = source("supabase/migrations/155_platform_scoped_staff_roles.sql");
  const start = sql.indexOf("CREATE FUNCTION platform_private.staff_access_evaluate(");
  assert.ok(start > 0, "155 defines the evaluator");
  const open = sql.indexOf("$$", start) + 2;
  return sql.slice(open, sql.indexOf("$$", open));
}

test("261 asserts the exact 155 source of the evaluator and replaces one fragment of it", () => {
  const sql = source(MIGRATION);
  const body = evaluatorBodyOf155();
  const expectedMd5 = sql.match(/expected_md5 CONSTANT TEXT := '([0-9a-f]{32})'/u)?.[1];
  assert.equal(createHash("md5").update(body).digest("hex"), expectedMd5, "the md5 in 261 is the md5 of 155's body");
  const oldFragment = sql.match(/old_fragment CONSTANT TEXT :=\s*\$old\$([\s\S]*?)\$old\$/u)?.[1];
  assert.equal(oldFragment, "p_resource_kind IN ('lead','staff_task','sales_register')");
  assert.equal(body.split(oldFragment).length - 1, 1, "the replaced fragment occurs exactly once");
  assert.match(sql, /IF pg_catalog\.md5\(installed_source\) IS DISTINCT FROM expected_md5 THEN\s*RAISE EXCEPTION 'whatsapp_team_inbox_source_drift/u);
  assert.match(sql, /IF matches IS DISTINCT FROM 1 THEN\s*RAISE EXCEPTION/u);
  assert.match(sql, /^BEGIN;$/mu);
  assert.match(sql, /^COMMIT;$/mu);
});

test("261 only ADDS one context row: sales queue, the two WhatsApp keys, never the receiving-assignment path", () => {
  const sql = source(MIGRATION);
  const added = sql.match(/new_fragment CONSTANT TEXT :=\s*\$new\$([\s\S]*?)\$new\$/u)?.[1] ?? "";
  // The old fragment is kept verbatim at the front: nothing the evaluator did before is removed.
  assert.ok(added.startsWith("p_resource_kind IN ('lead','staff_task','sales_register')\n"));
  assert.match(added, /UNION ALL SELECT p_membership_id,NULL::UUID,NULL::TEXT WHERE NOT p_receiving_assignment/u);
  assert.match(added, /AND p_resource_kind='conversation'/u);
  assert.match(added, /AND p_permission_key IN \('communication\.read\.full','communication\.manual\.send'\)/u);
  assert.match(added, /FROM platform\.communication_conversations team_inbox/u);
  assert.match(added, /team_inbox\.organization_id=p_organization_id AND team_inbox\.id=p_resource_id/u);
  assert.match(added, /team_inbox\.queue='sales'/u);
  // Exactly two permission keys and one queue: nothing else is named by the new row.
  assert.deepEqual([...added.matchAll(/'([a-z]+(?:\.[a-z]+)+)'/gu)].map((match) => match[1]).sort(),
    ["communication.manual.send", "communication.read.full"]);
  assert.equal(/curator/iu.test(added), false, "the handed-off (curator) queue stays owner-scoped");
  // No new object, grant or data change: only the evaluator is replaced.
  assert.equal(/\b(CREATE\s+(TABLE|FUNCTION|POLICY|TRIGGER|INDEX)|DROP\s|ALTER\s|GRANT\s|REVOKE\s|INSERT\s|UPDATE\s|DELETE\s)/iu
    .test(sql.replace(/--.*$/gmu, "").replace(/\$(old|new)\$[\s\S]*?\$\1\$/gu, "")), false);
});

test("261 does not touch migrations 259/260 and is independent of 260's needles", () => {
  const sql = source(MIGRATION).replace(/--.*$/gmu, "");
  for (const needle of ["259_", "260_", "waha_history", "history.message", "private_waha_history_binding", "acquire_waha_canonical_identity"]) {
    assert.equal(sql.includes(needle), false, needle);
  }
});

test("since 06.10.2026 several members answer in a row; a failed send says exactly why, never «a colleague already answered»", () => {
  const chat = source("src/lib/v3/whatsapp-chat.ts");
  assert.match(chat, /stale_source: "Пока вы писали, клиент прислал новое сообщение\. Проверьте ответ и отправьте ещё раз\."/u);
  assert.match(chat, /CONNECTION_LOST_COPY = "Связь прервалась — неизвестно, ушло ли сообщение\. «Повторить» не отправит его дважды\."/u);
  assert.doesNotMatch(chat, /коллега уже ответил/u);
  // A refusal before anything was written comes back as its reason; a broken
  // connection after the durable authorization is «unavailable» and replays safely.
  const actions = source("src/lib/platform-provider-actions.ts");
  assert.match(actions, /if \(error instanceof PlatformManualSendRefusedError\) \{\s*return result\(await refusalStatus\(actor, error, parsed\.conversationId, parsed\.sourceMessageId\)\);\s*\}\s*return result\("unavailable"\);/u);
  // The stale-source refusal of a closed chat is named as closed, not as a new customer message.
  assert.match(chat, /closed: "Диалог закрыли — ответить из CRM нельзя\. Текст остался в поле\."/u);
});

test("the Postgres harness runs the multi-reply suite right after migration 266", () => {
  const harness = source("scripts/test-runners/test-postgres-authorization.sh");
  assert.match(harness, /if \[\[ "\$\(basename "\$migration"\)" == 266_\* \]\]; then\s+docker exec "\$container_name" \\\s+psql -X -v ON_ERROR_STOP=1 -h 127\.0\.0\.1 -U postgres -d "\$test_database" \\\s+-f \/workspace\/supabase\/tests\/platform_whatsapp_chat_replies\.sql\s+fi/u);
  const suite = source("supabase/tests/platform_whatsapp_chat_replies.sql");
  assert.match(suite, /N266_WHATSAPP_CHAT_REPLIES_SUITE_START/u);
  assert.match(suite, /^ROLLBACK;$/mu, "the suite leaves no rows");
});

test("the Postgres harness runs the real-chain suite right after migration 261", () => {
  const harness = source("scripts/test-runners/test-postgres-authorization.sh");
  assert.match(harness, /if \[\[ "\$\(basename "\$migration"\)" == 261_\* \]\]; then\s+docker exec "\$container_name" \\\s+psql -X -v ON_ERROR_STOP=1 -h 127\.0\.0\.1 -U postgres -d "\$test_database" \\\s+-f \/workspace\/supabase\/tests\/platform_whatsapp_team_inbox\.sql\s+fi/u);
  const suite = source("supabase/tests/platform_whatsapp_team_inbox.sql");
  assert.match(suite, /N261_WHATSAPP_TEAM_INBOX_SUITE_START/u);
  assert.match(suite, /^ROLLBACK;$/mu, "the suite leaves no rows");
  // Two different non-owners answer one conversation (4b), and the identity and
  // assignment filters still bind (4c evaluator, 4d real RPCs with a valid JWT).
  assert.match(suite, /-- 4b\. Two DIFFERENT non-owners reply in the same conversation/u);
  assert.match(suite, /two different non-owners answered in one conversation/u);
  for (const state of ["membership inactive", "membership blocked", "membership invited", "profile blocked", "role archived", "assignment revoked"]) {
    assert.ok(suite.includes(`'${state}'`), state);
  }
  assert.match(suite, /revoked assignment, valid JWT: the send request is refused/u);
});
