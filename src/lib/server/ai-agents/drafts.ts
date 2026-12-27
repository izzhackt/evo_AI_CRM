import "server-only";

import {
  AI_AGENT_LIMITS,
  AI_AGENT_RUNTIME_RPC,
  AI_AGENT_STAFF_RPC,
  isAiAgentKey,
  type AiAgentDraftDecisionResult,
  type AiAgentDraftStatus,
  AI_AGENT_DRAFT_STATUSES,
} from "../../ai-agents/contract.ts";
import { isStaffPreview } from "../../platform-access.ts";
import {
  callRpc, failureHas, isRecord, resolveDeps, staffContextAllows, stringOrNull, UUID_PATTERN, type AiAgentsRuntimeDeps, type AiAgentsStaffContext,
} from "./deps.ts";
import type { WhatsAppChatSendResult } from "../../v3/whatsapp-chat.ts";
import { aiAgentSendStepId } from "./whatsapp-send.ts";

/*
 * Контракт §C.2.6: решение сотрудника по черновику агента. Право и состояние
 * проверяет БД; одобренный черновик кабинета уходит сразу в чат дела.
 *
 * WhatsApp (решение владельца 27.12.2026, миграция 481): нажатие «Одобрить и
 * отправить» — это отправка самого сотрудника. `ai_agents_draft_approve_send_v1`
 * одной транзакцией принимает решение и разрешает обычный ручной ответ от его
 * имени; доставляет то же действие, что ответ из чата, с ключом из базы, поэтому
 * повтор нажатия не шлёт второй копии. Итог пишется в черновик. Путь самого
 * агента (whatsapp-send.ts, режим «Авто») здесь не используется.
 */

type ChatSendInput = Readonly<{ conversationId: string; sourceMessageId: string; requestId: string; text: string }>;

export type DecideDraftExtras = Readonly<{
  /** Доставка разрешённой базой отправки; по умолчанию — действие чата. Подменяется в тестах. */
  deliver?: (send: ChatSendInput) => Promise<WhatsAppChatSendResult>;
}>;

const deliverByChat = async (send: ChatSendInput): Promise<WhatsAppChatSendResult> =>
  (await import("../../platform-provider-actions.ts")).sendPlatformWhatsAppMessageAction(send);

const DRAFT_STATUSES: readonly string[] = AI_AGENT_DRAFT_STATUSES;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function bad(code: Extract<AiAgentDraftDecisionResult, { ok: false }>["code"], message: string): AiAgentDraftDecisionResult {
  return { ok: false, code, message };
}

const asStatus = (value: unknown): AiAgentDraftStatus | null =>
  typeof value === "string" && DRAFT_STATUSES.includes(value) ? (value as AiAgentDraftStatus) : null;

/** Итог доставки словами черновика; null — отправка ещё идёт в другом запросе, он и отметит. */
function draftOutcome(delivery: WhatsAppChatSendResult | null): Readonly<{ status: "sent" | "failed"; failureCode: string | null }> | null {
  // Доставка оборвалась или взятая отправка без ответа — сказать, ушло ли, нельзя.
  if (delivery === null || delivery.status === "unknown" || (delivery.status === "unavailable" && delivery.workItemId !== null)) {
    return { status: "failed", failureCode: "unknown_result" };
  }
  if (delivery.status === "sending") return null;
  if (delivery.status === "sent") return { status: "sent", failureCode: null };
  return { status: "failed", failureCode: delivery.status === "rejected" ? "provider_error" : "not_sent" };
}

export async function decideAiAgentDraftImpl(
  ctx: AiAgentsStaffContext,
  input: Readonly<{ draftId: string; decision: "approve" | "discard"; editedText?: string | null; requestId: string }>,
  overrides?: Partial<AiAgentsRuntimeDeps>,
  extras: DecideDraftExtras = {},
): Promise<AiAgentDraftDecisionResult> {
  if (isStaffPreview(ctx.actor)) return bad("preview_read_only", "В режиме просмотра роли решения недоступны");
  const edited = input.editedText ?? null;
  if (
    !UUID_PATTERN.test(input.draftId) || !UUID_PATTERN.test(input.requestId)
    || (input.decision !== "approve" && input.decision !== "discard")
    || (edited !== null && (typeof edited !== "string" || !edited.trim() || edited.length > AI_AGENT_LIMITS.portalTextMaxChars || CONTROL_CHARACTERS.test(edited)))
    || (input.decision === "discard" && edited !== null)
  ) {
    return bad("invalid_input", "Проверьте текст сообщения");
  }
  const deps = resolveDeps(overrides);
  const organizationId = ctx.actor.organizationId;

  // 1. Правило ролей (агенты роли в контексте): чей черновик — по его записи в базе. Чтения сотрудника по id черновика нет, а
  //    решение уже меняет запись, поэтому агента черновика читает рантайм и до решения: агент не роли — отказ, не прочиталось —
  //    решения нет (неизвестно, чей черновик). Наружу из этого чтения ничего не уходит.
  if (ctx.agentKeys) {
    const owner = await callRpc(await deps.serviceClient(), AI_AGENT_RUNTIME_RPC.draftGet, {
      p_organization_id: organizationId,
      p_draft_id: input.draftId,
    });
    if (!owner.ok) {
      deps.log({ op: "draft_owner", status: "error", code: owner.code });
      return bad("unavailable", "Не удалось сохранить решение. Повторите позже");
    }
    const agentKey = isRecord(owner.data) ? owner.data.agentKey : null;
    if (!isAiAgentKey(agentKey) || !staffContextAllows(ctx, agentKey)) return bad("forbidden", "Нет права решать по сообщениям ИИ-агентов");
  }

  // 2. Решение — RPC сотрудника: право, срок и состояние проверяет база. Одобрение WhatsApp тем же вызовом разрешает отправку.
  const approving = input.decision === "approve";
  const decided = await callRpc(ctx.staffClient, approving ? AI_AGENT_STAFF_RPC.draftApproveSend : AI_AGENT_STAFF_RPC.draftDecide, {
    p_organization_id: organizationId,
    p_draft_id: input.draftId,
    ...(approving ? {} : { p_decision: input.decision }),
    p_edited_text: edited,
    p_request_id: input.requestId,
  });
  if (!decided.ok) {
    if (decided.code === "42501") return bad("forbidden", "Нет права решать по сообщениям ИИ-агентов");
    if (failureHas(decided, "ai_agent_draft_not_pending") || (!approving && decided.code === "55000")) return bad("not_pending", "Это сообщение уже обработано или устарело");
    if (decided.code === "22023" || decided.code === "40001") return bad("invalid_input", "Проверьте текст сообщения");
    deps.log({ op: "draft_decide", status: "error", code: decided.code });
    return bad("unavailable", "Не удалось сохранить решение. Повторите позже");
  }
  const result = isRecord(decided.data) ? decided.data : {};
  if (input.decision === "discard") return { ok: true, status: "discarded", failureCode: null };

  const channel = result.channel;
  const approver = stringOrNull(result.approverMembershipId) ?? ctx.actor.membershipId;

  // 3. Одобренное уходит сразу.
  if (channel === "portal") {
    const sent = await callRpc(await deps.serviceClient(), AI_AGENT_RUNTIME_RPC.portalSend, {
      p_organization_id: organizationId,
      p_draft_id: input.draftId,
      p_sender_membership_id: approver,
      p_request_id: aiAgentSendStepId(input.draftId, input.requestId, "portal"),
    });
    if (sent.ok) return { ok: true, status: "sent", failureCode: null };
    if (sent.code === "P0002") {
      await callRpc(await deps.serviceClient(), AI_AGENT_RUNTIME_RPC.draftMark, {
        p_organization_id: organizationId,
        p_draft_id: input.draftId,
        p_status: "failed",
        p_failure_code: "target_not_found",
        p_sent_by_membership_id: null,
        p_provider: null,
      });
      return { ok: true, status: "failed", failureCode: "target_not_found" };
    }
    deps.log({ op: "draft_portal_send", status: "error", code: sent.code });
    return bad("unavailable", "Не удалось отправить на портал студента. Повторите позже");
  }

  if (channel === "whatsapp") {
    // База не разрешила отправку и записала причину в черновик (или повтор нажатия нашёл уже отправленное): ничего не уходит.
    if (result.authorized !== true) {
      const status = asStatus(result.status);
      if (!status) return bad("unavailable", "Не удалось отправить в WhatsApp. Повторите позже");
      return { ok: true, status, failureCode: stringOrNull(result.reason) };
    }
    let delivery: WhatsAppChatSendResult | null = null;
    try {
      delivery = await (extras.deliver ?? deliverByChat)({
        conversationId: String(result.conversationId),
        sourceMessageId: String(result.sourceMessageId),
        requestId: String(result.sendRequestId),
        text: String(result.sendText),
      });
    } catch {
      deps.log({ op: "draft_deliver", status: "error" });
    }
    const outcome = draftOutcome(delivery);
    if (!outcome) return { ok: true, status: "sending", failureCode: null };
    const marked = await callRpc(await deps.serviceClient(), AI_AGENT_RUNTIME_RPC.draftMark, {
      p_organization_id: organizationId,
      p_draft_id: input.draftId,
      p_status: outcome.status,
      p_failure_code: outcome.failureCode,
      p_sent_by_membership_id: outcome.status === "sent" ? approver : null,
      p_provider: delivery?.messageId ? { messageId: delivery.messageId } : null,
    });
    if (!marked.ok) deps.log({ op: "draft_mark", status: "error", code: marked.code });
    return { ok: true, status: outcome.status, failureCode: outcome.failureCode };
  }

  return bad("unavailable", "Не удалось определить канал сообщения");
}
