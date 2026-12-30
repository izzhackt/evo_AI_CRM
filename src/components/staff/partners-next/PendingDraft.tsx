"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { sendB2bChatMessageAction } from "@/lib/b2b-actions";
import {
  B2B_CHANNEL_LABELS, B2B_ERROR_LABELS, B2B_KIND_OF_MESSAGE_LABELS, B2B_REFUSAL_LABELS, b2bMailto, type B2bChat,
  type B2bPending,
} from "@/lib/v3/b2b";
import { SEND_REFUSAL_COPY } from "@/lib/v3/whatsapp-chat";

import { useB2bCommand } from "./useB2bCommand";

/**
 * Письмо, которое ждёт человека. Почта: одобрить → открыть в своей почте → отметить отправленным. WhatsApp и Instagram:
 * «Одобрить и отправить» — ручной ответ в чат, где партнёр написал последним; номер виден до нажатия.
 */
export function PendingDraft({ partnerId, pending, chats, email, readOnly }: Readonly<{
  partnerId: string; pending: B2bPending; chats: readonly B2bChat[]; email: string | null; readOnly: boolean;
}>) {
  const router = useRouter();
  const { run, busy, message, setMessage } = useB2bCommand();
  const [sending, startSending] = useTransition();
  const [delivery, setDelivery] = useState<string | null>(null);
  const sendKey = useRef<string | null>(null);
  const chat = pending.channel !== "email";
  const targets = chats.filter((item) => item.linked && !item.excluded && item.channel === pending.channel && item.lastInboundMessageId);
  const [picked, setPicked] = useState<string | null>(null);
  const target = targets.find((item) => item.conversationId === picked) ?? targets[0] ?? null;

  function send() {
    if (!target) return;
    setMessage(null);
    setDelivery(null);
    sendKey.current ??= crypto.randomUUID();
    startSending(async () => {
      const result = await sendB2bChatMessageAction({
        partnerId, messageId: pending.id, conversationId: target.conversationId, requestId: sendKey.current,
      });
      if (!result.ok) {
        setMessage((result.refusal && B2B_REFUSAL_LABELS[result.refusal]) || B2B_ERROR_LABELS[result.code] || B2B_ERROR_LABELS.unavailable);
      } else if (result.status !== "sent") {
        setDelivery(SEND_REFUSAL_COPY[result.status] ?? "Отправка не подтверждена — проверьте чат в Inbox.");
        // Неясный исход повторяется с тем же ключом (копии не будет); отказ — новой попыткой с новым.
        if (!["unknown", "queued", "sending", "unavailable"].includes(result.status)) sendKey.current = null;
      } else if (!result.recorded) {
        setDelivery("Ушло. Отметка не сохранилась — нажмите «Уже отправлено».");
      }
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="b2b-pending" className="grid gap-2 rounded-card border border-border bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="b2b-pending" className="t-item text-fg">
          {B2B_KIND_OF_MESSAGE_LABELS[pending.kind]} · {B2B_CHANNEL_LABELS[pending.channel]}
        </h3>
        <StatusChip label={pending.status === "draft" ? "Черновик" : "Одобрено"} tone="warn" />
        {pending.author === "agent" ? <span className="t-caption text-fg-3">написал агент</span> : null}
      </div>
      {pending.subject ? <p className="t-label text-fg">{pending.subject}</p> : null}
      <p className="t-body-compact whitespace-pre-wrap break-words text-fg">{pending.body}</p>
      {pending.refusal ? <p className="t-body-compact text-danger">{B2B_REFUSAL_LABELS[pending.refusal] ?? B2B_ERROR_LABELS.unavailable}</p> : null}
      {chat && target && !readOnly ? (
        targets.length > 1 ? (
          <label className="t-caption flex flex-wrap items-center gap-2 text-fg-3">
            Уйдёт в чат
            <NativeSelect value={target.conversationId} onChange={(event) => setPicked(event.target.value)}>
              {targets.map((item) => <option key={item.conversationId} value={item.conversationId}>{item.label}</option>)}
            </NativeSelect>
          </label>
        ) : <p className="t-caption text-fg-3">Уйдёт в чат {target.label}</p>
      ) : null}
      {readOnly ? null : (
        <div className="flex flex-wrap gap-2">
          {chat ? (
            <>
              <Button onClick={send} disabled={sending || busy || !target || pending.refusal !== null}>
                {sending ? "Отправляем…" : pending.status === "draft" ? "Одобрить и отправить" : "Отправить в чат"}
              </Button>
              {/* Неясный исход проверяют в чате: ушло — отмечают здесь, повторно не отправляя. */}
              {pending.status === "approved" ? (
                <Button variant="outline" onClick={() => run("message.sent", { messageId: pending.id, via: "inbox" })} disabled={busy || sending}>
                  Уже отправлено
                </Button>
              ) : null}
            </>
          ) : pending.status === "draft" ? (
            <Button onClick={() => run("draft.approve", { messageId: pending.id })} disabled={busy || pending.refusal !== null}>Одобрить</Button>
          ) : (
            <>
              {email && !pending.refusal ? (
                <Button asChild><a href={b2bMailto(email, pending.subject, pending.body)}>Открыть письмо</a></Button>
              ) : null}
              <Button variant="outline" onClick={() => run("message.sent", { messageId: pending.id, via: "manual" })} disabled={busy}>
                Отметить отправленным
              </Button>
            </>
          )}
          <Button variant="ghost" onClick={() => run("draft.discard", { messageId: pending.id })} disabled={busy || sending}>Отменить</Button>
        </div>
      )}
      {message || delivery ? <p role="alert" className="t-body-compact text-danger">{message ?? delivery}</p> : null}
    </section>
  );
}
