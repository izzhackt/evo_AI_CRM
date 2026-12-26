import "server-only";

/**
 * Шаг перед отправкой PDF (миграция 462): база проверяет право, чат и ворота отправки, запоминает файл за этим requestId
 * и отдаёт подпись «📎 имя.pdf». Дальше идёт та же цепочка, что у текста. Отказ здесь — клиенту ничего не ушло.
 */
type StaffRpc = {
  schema(name: "platform"): { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
};

export type QuickReplyFilePreparation =
  | Readonly<{ finalText: string }>
  | Readonly<{ refusal: "forbidden" | "receive_only" | "file_gone" | "invalid" | "unavailable" }>;

export async function prepareQuickReplyFileSend(
  staffClient: unknown,
  input: Readonly<{ organizationId: string; conversationId: string; nodeId: string; requestId: string }>,
): Promise<QuickReplyFilePreparation> {
  const { data, error } = await (staffClient as StaffRpc).schema("platform").rpc("quick_reply_file_send_prepare_v1", {
    p_organization_id: input.organizationId,
    p_conversation_id: input.conversationId,
    p_node_id: input.nodeId,
    p_request_id: input.requestId,
  });
  if (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (code === "42501") return { refusal: "forbidden" };
    if (code === "55000" && String(message ?? "").startsWith("receive_only")) return { refusal: "receive_only" };
    if (code === "P0002") return { refusal: "file_gone" };
    if (code === "PT409" || code === "22023") return { refusal: "invalid" };
    return { refusal: "unavailable" };
  }
  const finalText = (data as { finalText?: unknown } | null)?.finalText;
  return typeof finalText === "string" && finalText !== "" ? { finalText } : { refusal: "unavailable" };
}
