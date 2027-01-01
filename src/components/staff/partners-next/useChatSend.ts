"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { sendB2bChatMessageAction } from "@/lib/b2b-actions";
import { B2B_ERROR_LABELS, B2B_REFUSAL_LABELS, type B2bChat, type B2bPending } from "@/lib/v3/b2b";
import { SEND_REFUSAL_COPY } from "@/lib/v3/whatsapp-chat";

/** Отправка ответа в чат партнёра: только туда, где он сам написал; с двумя номерами выбирает человек. */
export function useChatSend(partnerId: string, pending: B2bPending, chats: readonly B2bChat[], onSent: () => void, onFail: (text: string) => void) {
  const router = useRouter();
  const [sending, startSending] = useTransition();
  const [picked, pick] = useState<string | null>(null);
  const sendKey = useRef<string | null>(null);
  const targets = chats.filter((item) => item.linked && !item.excluded && item.channel === pending.channel && item.lastInboundMessageId);
  const target = targets.find((item) => item.conversationId === picked) ?? targets[0] ?? null;

  function send() {
    if (!target) return;
    sendKey.current ??= crypto.randomUUID();
    startSending(async () => {
      let result;
      try {
        result = await sendB2bChatMessageAction({
          partnerId, messageId: pending.id, conversationId: target.conversationId, requestId: sendKey.current,
        });
      } catch (error) {
        unstable_rethrow(error);
        // Исход неизвестен: ключ отправки остаётся, повтор не уйдёт вторым сообщением.
        onFail("Отправка не подтверждена — проверьте чат в Inbox.");
        return;
      }
      if (!result.ok) {
        onFail((result.refusal && B2B_REFUSAL_LABELS[result.refusal]) || B2B_ERROR_LABELS[result.code] || B2B_ERROR_LABELS.unavailable);
      } else if (result.status !== "sent") {
        onFail(SEND_REFUSAL_COPY[result.status] ?? "Отправка не подтверждена — проверьте чат в Inbox.");
        // Неясный исход повторяется с тем же ключом (копии не будет); отказ — новой попыткой с новым.
        if (!["unknown", "queued", "sending", "unavailable"].includes(result.status)) sendKey.current = null;
      } else if (!result.recorded) {
        onFail("Ушло. Отметка не сохранилась — нажмите «Уже отправлено».");
      } else {
        onSent();
      }
      router.refresh();
    });
  }

  return { targets, target, pick, send, sending };
}
export type ChatSend = ReturnType<typeof useChatSend>;
