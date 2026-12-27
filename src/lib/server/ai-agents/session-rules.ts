import "server-only";

import { effectiveAiAgentInstructions } from "../../../content/ai-agents/index.ts";
import { AI_AGENT_RUNTIME_RPC, type AiAgentKey } from "../../ai-agents/contract.ts";
import type { AnthropicClient, AnthropicJson } from "./anthropic.ts";
import { callRpc, isRecord, stringOrNull, type AiAgentsRuntimeDeps } from "./deps.ts";
import { eventText } from "./events.ts";

/*
 * Правка правил действует и в уже открытом чате (27.12.2026). Системный промпт сессии Claude закреплён на всю её жизнь,
 * поэтому новую редакцию CRM досылает событием `system.message` вместе со следующим сообщением сотрудника — один раз на
 * изменение (platform.claude.com/docs/en/managed-agents/events-and-streaming, «Send system messages»). Что действует в
 * сессии, видно по ней самой: последнее такое событие, а если его не было — `system` агента на момент создания.
 */

const HEADER = "Сотрудник EVO изменил правила агента. Ниже — их новая редакция целиком: она заменяет прежние правила, дальше действуй только по ней.";

const normalize = (text: string): string => text.replace(/\r\n?/gu, "\n").trim();

/** `event` — что дослать вместе с сообщением (null — правила сессии не устарели); `ok: false` — правила CRM не прочитались. */
export async function sessionRulesUpdate(args: Readonly<{
  anthropic: AnthropicClient;
  deps: AiAgentsRuntimeDeps;
  organizationId: string;
  agentKey: AiAgentKey;
  sessionId: string;
  session: AnthropicJson;
}>): Promise<Readonly<{ ok: true; event: AnthropicJson | null }> | Readonly<{ ok: false }>> {
  const started = isRecord(args.session.agent) ? stringOrNull(args.session.agent.system) : null;
  if (!started) return { ok: true, event: null };

  const loaded = await callRpc(await args.deps.serviceClient(), AI_AGENT_RUNTIME_RPC.get, {
    p_organization_id: args.organizationId, p_key: args.agentKey,
  });
  if (!loaded.ok || !isRecord(loaded.data)) return { ok: false };
  const rules = effectiveAiAgentInstructions(args.agentKey, stringOrNull(loaded.data.instructionsOverride));
  if (!rules.trim()) return { ok: true, event: null };

  const sent = await args.anthropic.sessions.listEvents(args.sessionId, { order: "desc", limit: 1, types: ["system.message"] });
  const last = sent.data[0];
  const inForce = last ? eventText(last.content).replace(HEADER, "") : started;
  if (normalize(inForce) === normalize(rules)) return { ok: true, event: null };
  return { ok: true, event: { type: "system.message", content: [{ type: "text", text: `${HEADER}\n\n${rules}` }] } };
}
