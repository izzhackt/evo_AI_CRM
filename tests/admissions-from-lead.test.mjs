import assert from "node:assert/strict";
import test from "node:test";

import {
  admissionsFromLeadMessage,
  admissionsLeadCountry,
  parseAdmissionsFromLeadPayload,
  parseAdmissionsLeadPicks,
} from "../src/lib/admissions-from-lead-contract.ts";

const ORG = "41000000-0000-4000-8000-000000000001";
const LEAD = "41000000-0000-4000-8000-0000000000a1";
const CASE = "41000000-0000-4000-8000-0000000000c1";
const CURATOR = "41000000-0000-4000-8000-0000000000d1";

test("поиск «Из лидов»: строки читаются терпимо, лишние ключи не мешают, кривые строки пропускаются", () => {
  const leads = parseAdmissionsLeadPicks({
    organization_id: ORG,
    future_key: true,
    leads: [
      { lead_id: LEAD.toUpperCase(), display_name: " Тест Лид ", phone: "+996 555 000 001", direction: "CN",
        sales_owner_name: "Продажи Т.", sale_recorded: true, student_case_id: CASE, new_column: 1 },
      { lead_id: "not-a-uuid", display_name: "Без id" },
      { lead_id: LEAD, display_name: "  " },
      { lead_id: LEAD, display_name: "Без продажи", sale_recorded: "yes", student_case_id: "nope" },
    ],
  }, ORG);
  assert.deepEqual(leads, [
    { leadId: LEAD, name: "Тест Лид", phone: "+996 555 000 001", direction: "CN", salesOwnerName: "Продажи Т.",
      saleRecorded: true, studentCaseId: CASE },
    { leadId: LEAD, name: "Без продажи", phone: null, direction: null, salesOwnerName: null, saleRecorded: false, studentCaseId: null },
  ]);
  assert.equal(parseAdmissionsLeadPicks({ organization_id: "other", leads: [] }, ORG), null, "чужая организация");
  assert.equal(parseAdmissionsLeadPicks({ organization_id: ORG }, ORG), null, "без списка");
  assert.equal(parseAdmissionsLeadPicks(null, ORG), null);
});

test("страна дела по направлению лида: одна страна подставляется, Европа и пусто — выбрать руками", () => {
  assert.equal(admissionsLeadCountry("CN"), "CN");
  assert.equal(admissionsLeadCountry("MY"), "MY");
  assert.equal(admissionsLeadCountry("EU"), "");
  assert.equal(admissionsLeadCountry(null), "");
  assert.equal(admissionsLeadCountry("XX"), "");
});

test("команда «Из лидов» принимает только страну, куратора и этап", () => {
  assert.deepEqual(parseAdmissionsFromLeadPayload({ country: "CN", curatorMembershipId: CURATOR.toUpperCase(), pipelineStage: "documents" }),
    { country: "CN", curatorMembershipId: CURATOR, pipelineStage: "documents" });
  assert.deepEqual(parseAdmissionsFromLeadPayload({}), {});
  assert.equal(parseAdmissionsFromLeadPayload({ country: "CN", name: "Имя" }), null, "имя берётся у лида, а не из формы");
  assert.equal(parseAdmissionsFromLeadPayload({ country: "ZZ" }), null);
  assert.equal(parseAdmissionsFromLeadPayload({ curatorMembershipId: "x" }), null);
  assert.equal(parseAdmissionsFromLeadPayload({ pipelineStage: "Сбор документов" }), null, "этап — код, а не подпись");
  assert.equal(parseAdmissionsFromLeadPayload([]), null);
});

test("каждый ответ команды даёт человеческую фразу без кодов", () => {
  const results = [
    { status: "saved", studentCaseId: CASE, state: "active" },
    { status: "saved", studentCaseId: CASE, state: "pending" },
    { status: "case_exists", studentCaseId: CASE },
    ...["lead_unavailable", "forbidden", "curator_forbidden", "invalid", "request_conflict", "unavailable"].map((status) => ({ status })),
  ];
  const seen = new Set();
  for (const result of results) {
    const message = admissionsFromLeadMessage(result);
    assert.ok(message.length > 0);
    assert.doesNotMatch(message, /[a-z]+_[a-z]+/u, `${result.status}: без внутренних кодов`);
    seen.add(message);
  }
  assert.equal(seen.size, results.length, "у каждого ответа своя фраза");
});
