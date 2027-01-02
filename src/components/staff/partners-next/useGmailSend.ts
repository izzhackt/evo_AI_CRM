"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useTransition } from "react";

import { sendB2bGmailLetterAction } from "@/lib/b2b-gmail-actions";
import { B2B_REFUSAL_LABELS, type B2bPending } from "@/lib/v3/b2b";
import { b2bGmailSendMessage, type B2bGmailSendResult } from "@/lib/v3/b2b-gmail";

/** Одно нажатие «Отправить» из ящика: «Отправлено» говорим только после ответа сервера. */
export function useGmailSend(pending: B2bPending, onDone: (said: string) => void, onFail: (text: string | null) => void) {
  const router = useRouter();
  const [sending, startTransition] = useTransition();
  function send(to: string, subject: string) {
    onFail(null);
    startTransition(async () => {
      let result: B2bGmailSendResult;
      try {
        result = await sendB2bGmailLetterAction({ messageId: pending.id, to, subject, body: pending.body });
      } catch (error) {
        unstable_rethrow(error);
        // Ответа нет: письмо могло уйти.
        result = { status: "unknown" };
      }
      const message = b2bGmailSendMessage(result, B2B_REFUSAL_LABELS);
      if (message) onFail(message);
      else onDone("Отправлено");
      router.refresh();
    });
  }
  return { send, sending };
}
