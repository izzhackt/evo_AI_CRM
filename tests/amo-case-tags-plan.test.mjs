// Перенос тегов amoCRM на дела (scripts/amo-tags/plan-case-tags.mjs): план по выгрузке и сопоставлению, SQL прогона.
// Данные выдуманы. Сам прогон в базе — функция 397, её права проверяет supabase/tests/platform_case_tags.sql.
import assert from "node:assert/strict";
import test from "node:test";

import {
  AMO_TAG_REQUEST_NAMESPACE,
  cleanTagName,
  mappingSql,
  parseExport,
  parseMapping,
  planCaseTags,
  renderApplySql,
} from "../scripts/amo-tags/plan-case-tags.mjs";

const ORG = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const caseId = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("план: одна запись на (дело, тег); сделки без дела и с двумя делами не переносятся, а считаются", () => {
  const leads = parseExport({ source: "amocrm", pipelineId: 1, leads: [
    { id: 101, tags: ["ALEX"] },
    { id: 102, tags: ["CHIVISION", "chivision ", "Китай"] },
    { id: 103, tags: ["ALEX"] },
    { id: 104, tags: ["ZHASMIN"] },
    { id: 105, tags: [] },
    { id: 106, tags: ["   ", "x".repeat(61), "Amy"] },
  ] });
  const mapping = parseMapping([
    { case_id: caseId(1), deal_id: "101" },
    { case_id: caseId(2), deal_id: 102 },
    { case_id: caseId(3), deal_id: 104 },
    { case_id: caseId(4), deal_id: 104 },
    { case_id: caseId(6), deal_id: 106 },
  ]);
  const plan = planCaseTags(leads, mapping);
  assert.deepEqual(plan.writes, [
    { caseId: caseId(1), dealId: 101, tag: "ALEX" },
    { caseId: caseId(2), dealId: 102, tag: "CHIVISION" },
    { caseId: caseId(2), dealId: 102, tag: "Китай" },
    { caseId: caseId(6), dealId: 106, tag: "Amy" },
  ]);
  assert.deepEqual(plan.counts, { deals: 6, dealsWithTags: 5, matched: 3, unmatched: 1, ambiguous: 1, badTags: 2, writes: 4 });
  assert.deepEqual(plan.perTag, { ALEX: 1, CHIVISION: 1, "Китай": 1, Amy: 1 });
});

test("SQL прогона: от имени администратора, функцией приложения, с постоянным идентификатором запроса; откат или commit", () => {
  const plan = planCaseTags([{ dealId: 101, tags: ["O'Neil"] }], [{ caseId: caseId(1), dealId: 101 }]);
  const dry = renderApplySql(plan, { orgId: ORG, actorAuthUserId: ACTOR, actorMembershipId: MEMBER, mode: "rollback" });
  assert.match(dry, /set local role authenticated;/u);
  assert.match(dry, new RegExp(`'platform_membership_id', '${MEMBER}'`, "u"));
  assert.match(dry, /platform\.case_tag_add_v1\('11111111-1111-4111-8111-111111111111'::uuid, 'cccccccc-0000-4000-8000-000000000001'::uuid, null, 'O''Neil', public\.uuid_generate_v5/u);
  assert.match(dry, new RegExp(`'${AMO_TAG_REQUEST_NAMESPACE}'::uuid, 'evo:amo-tag:${ORG}:101:o''neil'`, "u"), "идентификатор — от организации, сделки и тега");
  assert.match(dry, /rollback;\n$/u);
  assert.doesNotMatch(dry, /commit;/u);
  assert.match(renderApplySql(plan, { orgId: ORG, actorAuthUserId: ACTOR, actorMembershipId: MEMBER, mode: "commit" }), /commit;\n$/u);
  assert.throws(() => renderApplySql(plan, { orgId: "nope", actorAuthUserId: ACTOR, actorMembershipId: MEMBER, mode: "rollback" }));
});

test("испорченная выгрузка или сопоставление — ошибка, а не тихий пропуск; запрос сопоставления — только внешние id amoCRM", () => {
  assert.throws(() => parseExport({ source: "other", leads: [] }));
  assert.throws(() => parseExport({ source: "amocrm", leads: [{ id: "x", tags: [] }] }));
  assert.throws(() => parseMapping([{ case_id: "not-uuid", deal_id: 1 }]));
  assert.equal(cleanTagName("  ALEX  "), "ALEX");
  assert.equal(cleanTagName("A\u0007"), null);
  const sql = mappingSql(ORG);
  assert.match(sql, /source_system = 'amocrm' and e\.external_object_type = 'lead'/u);
  assert.doesNotMatch(sql, /insert|update|delete/iu, "запрос только читает");
  assert.throws(() => mappingSql("x"));
});
