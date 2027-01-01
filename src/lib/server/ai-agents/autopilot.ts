import "server-only";

import {
  AI_AGENT_AUTOPILOT_DAILY_BUDGET_CENTS,
  AI_AGENT_AUTOPILOT_RPC,
  autopilotRunPrompt,
  isAutopilotKey,
  parseAutopilotRun,
  type AutopilotJudgement,
  type AutopilotLaunch,
} from "../../ai-agents/autopilot.ts";
import { AI_AGENT_RUNTIME_RPC } from "../../ai-agents/contract.ts";
import type { AnthropicClient } from "./anthropic.ts";
import { gateWhatsappDailyCap } from "./daily-cap.ts";
import { callRpc, isRecord, stringOrNull, truncate, type AiAgentsRuntimeDeps, type ServiceClient } from "./deps.ts";
import { anthropicFailure, anthropicRequestIdField, attachSessionToRun, createAgentSession, sessionCreateFailurePatch } from "./runs.ts";

/*
 * Авторежим кураторов внутри фоновой сверки (раз в ~5 минут). Что и когда делать, решает база: режим, тихие часы, «раз в
 * день», пределы сообщений. Здесь один вызов на включённого куратора и, где нужно суждение агента, один запуск Claude в
 * сутки под суточным лимитом трат. Журнал — только счётчики и фиксированные слова.
 */

export type AiAgentAutopilotReport = {
  ran: number; messages: number; tasks: number; proposals: number; launched: number; capped: number; failed: number;
};

/** «Функции нет» — миграция ещё не выложена: авторежима просто нет, это не сбой. */
const NOT_INSTALLED = new Set(["PGRST202", "42883"]);

export async function runAiAgentAutopilots(args: Readonly<{
  client: ServiceClient;
  anthropic: AnthropicClient;
  deps: AiAgentsRuntimeDeps;
  organizationId: string;
  keys: readonly string[];
  shouldStop: () => boolean;
}>): Promise<AiAgentAutopilotReport> {
  const report: AiAgentAutopilotReport = { ran: 0, messages: 0, tasks: 0, proposals: 0, launched: 0, capped: 0, failed: 0 };
  for (const key of args.keys.filter(isAutopilotKey)) {
    if (args.shouldStop()) break;
    const outcome = await callRpc(args.client, AI_AGENT_AUTOPILOT_RPC.run, {
      p_organization_id: args.organizationId, p_agent_key: key, p_now: new Date(args.deps.now()).toISOString(),
    });
    if (!outcome.ok) {
      if (!NOT_INSTALLED.has(outcome.code)) report.failed += 1;
      continue;
    }
    const run = parseAutopilotRun(outcome.data);
    if (!run) { report.failed += 1; continue; }
    if (run.status !== "ok") continue;
    report.ran += 1;
    report.messages += run.messages;
    report.tasks += run.tasks;
    report.proposals += run.proposals;
    if (run.launch && run.day && run.judgement.length > 0) {
      const result = await launch(args, run.launch, run.judgement, run.day);
      if (result) report[result] += 1;
    }
  }
  return report;
}

async function launch(
  args: Readonly<{ client: ServiceClient; anthropic: AnthropicClient; deps: AiAgentsRuntimeDeps; organizationId: string }>,
  target: AutopilotLaunch,
  items: readonly AutopilotJudgement[],
  day: string,
): Promise<"launched" | "capped" | "failed" | null> {
  const { client, anthropic, deps, organizationId } = args;
  const capCents = AI_AGENT_AUTOPILOT_DAILY_BUDGET_CENTS;
  const gate = await gateWhatsappDailyCap({
    client, organizationId, agentKey: target.key, runBudgetUsd: target.runBudgetUsd, capCents, deps,
  });
  if (!gate.ok) return "failed";
  if (gate.decision.blocked) return "capped";
  // Потолок запуска не больше остатка суточного лимита с учётом открытых запусков: один запуск его не перешагнёт.
  const leftUsd = Math.max(1, capCents - gate.decision.usedCents) / 100;
  const budgetUsd = target.runBudgetUsd > 0 ? Math.min(target.runBudgetUsd, leftUsd) : leftUsd;
  const text = autopilotRunPrompt(items);
  const reserved = await callRpc(client, AI_AGENT_RUNTIME_RPC.runReserve, {
    p_organization_id: organizationId, p_key: target.key, p_trigger_kind: "auto", p_dedupe_key: `auto:${day}`,
    p_started_by_membership_id: null, p_send_authority_sha256: null, p_prompt_preview: truncate(text, 500),
    p_model: target.model, p_agent_version: target.agentVersion,
  });
  const reservation = reserved.ok && isRecord(reserved.data) ? reserved.data : null;
  const runId = reservation?.reserved === true ? stringOrNull(reservation.runId) : null;
  if (!runId) return reserved.ok ? null : "failed";
  try {
    const sessionId = await createAgentSession(anthropic, {
      agentId: target.claudeAgentId, agentVersion: target.agentVersion, environmentId: target.environmentId,
      vaultId: target.vaultId, title: truncate(`${target.title} · Авторежим`, 120), text, budgetUsd, runId, agentKey: target.key,
    });
    const link = await attachSessionToRun({ anthropic, client, organizationId, runId, sessionId, agentKey: target.key, deps });
    return link.ok ? "launched" : "failed";
  } catch (error) {
    deps.log({ op: "autopilot_run", status: "error", agent: target.key, code: anthropicFailure(error).code, ...anthropicRequestIdField(error) });
    await callRpc(client, AI_AGENT_RUNTIME_RPC.runUpdate, {
      p_organization_id: organizationId, p_run_id: runId, p_patch: sessionCreateFailurePatch(error),
    });
    return "failed";
  }
}
