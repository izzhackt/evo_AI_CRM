"use server";

/**
 * «Партнёры»: команды экрана. Только настоящий администратор и не в просмотре («Preview never writes»); права, поля,
 * лимиты и стоп-слова проверяет база. Наружу уходят только постоянные коды, тексты базы остаются на сервере.
 */
import { randomUUID } from "node:crypto";

import { isStaffPreview } from "./platform-access";
import { requirePlatformStaffActor } from "./platform-guards";
import { createSupabaseServerClient } from "./supabase/server";
import { B2B_OPERATIONS, parseB2bCommandResult, parseB2bId, type B2bCommandResult, type B2bOperation } from "./v3/b2b";
import { readB2bCard } from "./v3/b2b-source";
import type { WhatsAppChatSendStatus } from "./v3/whatsapp-chat";
import { reportViewAsRefusal } from "./view-as.ts";

export type B2bErrorCode = "forbidden" | "invalid" | "duplicate" | "missing" | "unavailable";
export type B2bActionResult =
  | Readonly<{ ok: true; value: B2bCommandResult }>
  | Readonly<{ ok: false; code: B2bErrorCode }>;
export type B2bSendResult =
  /** `recorded: false` — ушло, но отметка «Отправлено» не сохранилась. */
  | Readonly<{ ok: true; status: WhatsAppChatSendStatus; recorded: boolean }>
  | Readonly<{ ok: false; code: B2bErrorCode | "no_chat"; refusal?: string }>;

const MAX_PAYLOAD = 32_000;

async function adminActor() {
  const actor = await requirePlatformStaffActor();
  if (actor.viewOnly) await reportViewAsRefusal();
  return actor.systemRole === "admin" && !isStaffPreview(actor) && !actor.viewOnly ? actor : null;
}

function errorCode(code: unknown): B2bErrorCode {
  if (code === "42501") return "forbidden";
  if (code === "22023" || code === "23514" || code === "23502") return "invalid";
  if (code === "23505") return "duplicate";
  return code === "P0002" ? "missing" : "unavailable";
}

async function command(
  organizationId: string,
  operation: B2bOperation,
  payload: Readonly<Record<string, unknown>>,
  requestId: string,
): Promise<B2bActionResult> {
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc("b2b_command_v1", {
      p_organization_id: organizationId, p_operation: operation, p_payload: payload, p_request_id: requestId,
    });
    if (error) return { ok: false, code: errorCode(error.code) };
    const value = parseB2bCommandResult(data);
    return value ? { ok: true, value } : { ok: false, code: "unavailable" };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function runB2bCommandAction(input: unknown): Promise<B2bActionResult> {
  const actor = await adminActor();
  if (!actor) return { ok: false, code: "forbidden" };
  if (!isRow(input) || Object.keys(input).length !== 3) return { ok: false, code: "invalid" };
  const operation = (B2B_OPERATIONS as readonly string[]).includes(input.operation as string) ? (input.operation as B2bOperation) : null;
  const requestId = parseB2bId(input.requestId);
  const payload = isRow(input.payload) ? input.payload : null;
  if (!operation || !requestId || !payload || JSON.stringify(payload).length > MAX_PAYLOAD) return { ok: false, code: "invalid" };
  return command(actor.organizationId, operation, payload, requestId);
}

/**
 * Одобрить и отправить ответ в привязанный чат WhatsApp или Instagram: та же ручная отправка, что из Inbox, от имени
 * нажавшего. `conversationId` — чат, который человек видел на экране; `requestId` нажатия — ключ отправки.
 */
export async function sendB2bChatMessageAction(input: unknown): Promise<B2bSendResult> {
  const actor = await adminActor();
  if (!actor) return { ok: false, code: "forbidden" };
  if (!isRow(input) || Object.keys(input).length !== 4) return { ok: false, code: "invalid" };
  const partnerId = parseB2bId(input.partnerId);
  const messageId = parseB2bId(input.messageId);
  const conversationId = parseB2bId(input.conversationId);
  const requestId = parseB2bId(input.requestId);
  if (!partnerId || !messageId || !conversationId || !requestId) return { ok: false, code: "invalid" };

  const card = await readB2bCard(actor, partnerId);
  if (card.status !== "ready") return { ok: false, code: card.status === "denied" ? "forbidden" : card.status };
  const pending = card.value.pending;
  if (!pending || pending.id !== messageId || pending.channel === "email") return { ok: false, code: "missing" };
  const chat = card.value.chats.find((item) => item.conversationId === conversationId && item.linked && !item.excluded
    && item.channel === pending.channel && item.lastInboundMessageId);
  if (!chat?.lastInboundMessageId) return { ok: false, code: "no_chat" };
  if (pending.status === "draft") {
    const approved = await command(actor.organizationId, "draft.approve", { messageId }, randomUUID());
    if (!approved.ok) return approved;
    if (approved.value.status !== "approved") return { ok: false, code: "invalid", refusal: approved.value.refusal ?? undefined };
  } else if (pending.refusal) {
    return { ok: false, code: "invalid", refusal: pending.refusal };
  }

  const { sendPlatformWhatsAppMessageAction } = await import("./platform-provider-actions");
  const delivery = await sendPlatformWhatsAppMessageAction({
    conversationId: chat.conversationId, sourceMessageId: chat.lastInboundMessageId, requestId, text: pending.body,
  });
  // Отмечаем «отправлено» только подтверждённую отправку; неясный исход проверяют в чате, повтор с тем же ключом безопасен.
  if (delivery.status !== "sent") return { ok: true, status: delivery.status, recorded: false };
  const marked = await command(actor.organizationId, "message.sent", { messageId, via: "inbox" }, randomUUID());
  return { ok: true, status: delivery.status, recorded: marked.ok && marked.value.status === "sent" };
}
