import assert from "node:assert/strict";
import test from "node:test";

import { buildAgentMarketingReport } from "../src/lib/ai-agents/marketing-report.ts";
import { AI_AGENT_LIMITS, AI_AGENT_TOOLS } from "../src/lib/ai-agents/contract.ts";
import { AI_AGENT_TOOL_GRANTS } from "../src/content/ai-agents/tool-grants.generated.ts";
import { executeAiAgentTool } from "../src/lib/server/ai-agents/mcp-tools.ts";

// Всё выдумано: организация, кампании, суммы.
const ORG = "77300000-0000-4000-8000-000000000001";
const PERIOD = { organizationId: ORG, from: "2026-12-01", to: "2026-12-31" };
const CHANNELS = ["instagram_ads", "instagram", "website_search", "referral", "other", "unknown"];

const spendRow = (id, amount, { from = "2026-12-01", to = "2026-12-31", currency = "USD", campaign = null } = {}) => ({
  id: `77300000-0000-4000-8000-${String(id).padStart(12, "0")}`, period_start: from, period_end: to,
  amount_minor: amount, currency, campaign, note: null, created_at: "2026-12-01T10:00:00+06:00",
});

/** Ответ базы (ядро обзора плюс кампании) с заданными лидами по каналам и договорами по каналам. */
function database({ leads = {}, contracts = {}, inside = [], partial = [], cabinetForms = 0, campaigns = [], omitted = 0 } = {}) {
  const total = CHANNELS.reduce((sum, key) => sum + (leads[key] ?? 0), 0);
  const salesKeys = [...CHANNELS, "without_lead"];
  const salesTotal = salesKeys.reduce((sum, key) => sum + (contracts[key] ?? 0), 0);
  const sum = (rows) => [...new Set(rows.map((row) => row.currency))].sort().map((currency) => ({
    currency, amount_minor: String(rows.filter((row) => row.currency === currency).reduce((a, row) => a + Number(row.amount_minor), 0)),
  }));
  const channelRow = (channel) => ({
    channel, leads: leads[channel] ?? 0, qualified: 0, handed_off: 0, contract: 0, contract_linked: 0, paid: 0,
    paid_without_amount: 0, paid_amounts: [], ai_assistant: 0,
    basis: { utm: 0, referrer: 0, staff: 0, corrected: 0, unknown: leads[channel] ?? 0 },
  });
  return {
    organization_id: ORG, from: PERIOD.from, to: PERIOD.to, time_zone: "Asia/Bishkek",
    cohort: {
      total, open_count: total, cabinet_forms: cabinetForms, source_keys: total ? { whatsapp: total - cabinetForms, ...(cabinetForms ? { platform_application: cabinetForms } : {}) } : {},
      repeat_submissions: 0,
      totals: { leads: total, qualified: 0, handed_off: 0, contract: 0, contract_linked: 0, paid: 0, paid_without_amount: 0 },
      channels: CHANNELS.map(channelRow),
    },
    sales: {
      total: salesTotal,
      channels: salesKeys.map((channel) => ({ channel, contracts: contracts[channel] ?? 0, linked_manually: 0, amount_missing: contracts[channel] ?? 0, amounts: [] })),
      reconciliation: { by_channel_plus_without_lead: salesTotal, report_sales: salesTotal, difference: 0, matches: true },
    },
    spend: { inside_period: inside, inside_totals: sum(inside), partially_overlapping: partial },
    campaigns,
    campaigns_omitted: omitted,
  };
}
const report = (input) => {
  const built = buildAgentMarketingReport(database(input), PERIOD);
  assert.ok(built, "the report is built");
  return built;
};

test("cost per lead and per contract are the screen's numbers", () => {
  const built = report({
    leads: { instagram_ads: 12, unknown: 5 }, contracts: { instagram_ads: 3, unknown: 1, without_lead: 2 },
    inside: [spendRow(1, "120000", { campaign: "winter" })], campaigns: [{ campaign: "winter", leads: 8, leads_with_contract: 1 }],
  });
  assert.deepEqual(built.overview.cost_per_lead,
    { amount: "100.00", currency: "USD", leads: 12, includes_unknown_source: false, at_least: false, spend_incomplete: false, reason: null });
  assert.deepEqual(built.overview.cost_per_contract,
    { amount: "400.00", currency: "USD", contracts: 3, contracts_of_unknown_origin: 3, small_sample: true, spend_incomplete: false, reason: null });
  assert.deepEqual(built.overview.spend, [{ currency: "USD", amount: "1200.00" }]);
  assert.equal(built.overview.spend_covers_period, true);
  assert.equal(built.overview.contracts_in_period, 6);
  assert.equal(built.overview.contracts_without_lead, 2);
  assert.deepEqual(built.campaigns, [{ campaign: "winter", leads: 8, leads_with_contract: 1, spend: [{ currency: "USD", amount: "1200.00" }] }]);
  assert.deepEqual(built.unknown_source, { leads: 5, of: 17 });
});

test("the lead price follows the screen's thresholds and floor rule, and both prices say when the spend is partial", () => {
  const unknown = report({ leads: { instagram_ads: 4, unknown: 8 }, inside: [spendRow(1, "120000")] });
  assert.deepEqual(unknown.overview.cost_per_lead,
    { amount: "100.00", currency: "USD", leads: 12, includes_unknown_source: true, at_least: true, spend_incomplete: false, reason: null });

  const half = { inside: [spendRow(1, "50000", { from: "2026-12-01", to: "2026-12-15" })], contracts: { instagram_ads: 2 } };
  const part = report({ leads: { instagram_ads: 10 }, ...half });
  assert.equal(part.overview.spend_covers_period, false);
  assert.deepEqual([part.overview.cost_per_lead.amount, part.overview.cost_per_lead.at_least], ["50.00", true]);
  // A lead of unknown source may have come from the ads: then the price can be lower too, so it is no floor.
  const open = report({ leads: { instagram_ads: 10, unknown: 5 }, ...half });
  assert.deepEqual([open.overview.cost_per_lead.at_least, open.overview.cost_per_lead.spend_incomplete], [false, true]);
  assert.deepEqual([open.overview.cost_per_contract.amount, open.overview.cost_per_contract.spend_incomplete], ["250.00", true]);

  const few = report({ leads: { instagram_ads: 2, unknown: 3 }, inside: [spendRow(1, "50000")] });
  assert.deepEqual(few.overview.cost_per_lead, { amount: null, currency: "USD", leads: 2, at_least: false, spend_incomplete: false, reason: "few_leads" });
  assert.equal(few.overview.cost_per_contract.reason, "no_contracts");
});

test("no spend, mixed currencies and spend that only touches the period give no price", () => {
  const none = report({ leads: { instagram_ads: 20 }, partial: [spendRow(2, "9000", { from: "2026-11-20", to: "2026-12-05" })] });
  assert.equal(none.overview.cost_per_lead.reason, "no_spend");
  assert.deepEqual(none.overview.spend, []);
  assert.deepEqual(none.spend_entries.map((row) => [row.amount, row.in_period]), [["90.00", false]]);

  const mixed = report({ leads: { instagram_ads: 20 }, inside: [spendRow(1, "100"), spendRow(2, "200", { currency: "KGS" })] });
  assert.equal(mixed.overview.cost_per_lead.reason, "mixed_currencies");
  assert.equal(mixed.overview.cost_per_contract.reason, "mixed_currencies");
  assert.deepEqual(mixed.overview.spend, [{ currency: "KGS", amount: "2.00" }, { currency: "USD", amount: "1.00" }]);
});

test("campaigns join leads and spend by name in any case; a funded campaign without tagged leads stays listed", () => {
  const built = report({
    leads: { instagram_ads: 12 }, campaigns: [{ campaign: "winter", leads: 8, leads_with_contract: 1 }], omitted: 3,
    inside: [spendRow(1, "9000", { campaign: "Winter " }), spendRow(2, "4000", { campaign: "bishkek" })],
  });
  assert.deepEqual(built.campaigns, [
    { campaign: "winter", leads: 8, leads_with_contract: 1, spend: [{ currency: "USD", amount: "90.00" }] },
    { campaign: "bishkek", leads: 0, leads_with_contract: 0, spend: [{ currency: "USD", amount: "40.00" }] },
  ]);
  assert.equal(built.campaigns_omitted, 3);
});

test("contact channels use the screen's words, Portal forms are counted apart and a broken answer gives no report", () => {
  const built = report({ leads: { unknown: 5 }, cabinetForms: 2 });
  assert.deepEqual(built.contact_channels, [{ label: "WhatsApp", leads: 3 }, { label: "Анкета в Портале", leads: 2 }]);
  const unsourced = built.channels.find((row) => row.channel === "unknown");
  assert.deepEqual([unsourced.leads, unsourced.portal_forms, built.unknown_source.leads], [5, 2, 3]);

  assert.equal(buildAgentMarketingReport({ ...database({ leads: { unknown: 5 } }), organization_id: "77300000-0000-4000-8000-000000000099" }, PERIOD), null);
  assert.equal(buildAgentMarketingReport(database({ campaigns: [{ campaign: "x", leads: 1, leads_with_contract: 2 }] }), PERIOD), null);
  assert.equal(buildAgentMarketingReport(null, PERIOD), null);
});

/* ------------------------------------------------- путь инструмента в MCP-сервере */

const TOOL = AI_AGENT_TOOLS.find((tool) => tool.name === "marketing_report");

function runtimeFor(answers) {
  const calls = [];
  return {
    calls,
    runtime: {
      client: { schema: () => ({ rpc: async (name, args) => {
        calls.push({ name, args });
        return answers[name] ?? { data: null, error: { code: "P0002", message: "not_found" } };
      } }) },
      sendWhatsAppDraft: async () => ({ status: "failed", failureCode: "unused" }),
      mcpOrigin: () => "https://crm.example.test",
      rpcDeadlineMs: 1000,
      maxOutputChars: AI_AGENT_LIMITS.toolOutputMaxChars,
      now: () => 0,
      log: () => {},
    },
  };
}
const DIRECTOR = { organizationId: ORG, agentKey: "director" };
const ARGS = { from: PERIOD.from, to: PERIOD.to };

test("only the director has the tool, and it answers with the built report", async () => {
  assert.equal(TOOL.kind, "read");
  assert.deepEqual(Object.entries(AI_AGENT_TOOL_GRANTS).filter(([, tools]) => tools.includes("marketing_report")).map(([key]) => key), ["director"]);

  const { runtime, calls } = runtimeFor({
    ai_agent_mcp_scope_check_v1: { data: { scoped: false, allowed: true, reason: null }, error: null },
    ai_agent_tool_marketing_report_v1: { data: database({ leads: { instagram_ads: 12 }, inside: [spendRow(1, "120000")] }), error: null },
  });
  const outcome = await executeAiAgentTool(runtime, DIRECTOR, TOOL, ARGS);
  assert.equal(outcome.status, "ok", outcome.result.content[0].text);
  assert.equal(JSON.parse(outcome.result.content[0].text).overview.cost_per_lead.amount, "100.00");
  assert.deepEqual(calls.map((call) => call.name), ["ai_agent_mcp_scope_check_v1", "ai_agent_tool_marketing_report_v1"]);
});

test("an event run cannot reach the report, and an unreadable answer is an error, not an empty report", async () => {
  const denied = runtimeFor({ ai_agent_mcp_scope_check_v1: { data: { scoped: true, allowed: false, reason: "report" }, error: null } });
  const refusal = await executeAiAgentTool(denied.runtime, DIRECTOR, TOOL, ARGS);
  assert.equal(refusal.errorCode, "forbidden");
  assert.deepEqual(denied.calls.map((call) => call.name), ["ai_agent_mcp_scope_check_v1"]);

  const broken = runtimeFor({
    ai_agent_mcp_scope_check_v1: { data: { scoped: false, allowed: true, reason: null }, error: null },
    ai_agent_tool_marketing_report_v1: { data: { campaigns: [] }, error: null },
  });
  assert.equal((await executeAiAgentTool(broken.runtime, DIRECTOR, TOOL, ARGS)).errorCode, "internal_error");
});
