"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { runB2bCommandAction } from "@/lib/b2b-actions";
import { B2B_ERROR_LABELS, B2B_REFUSAL_LABELS, type B2bCommandResult, type B2bOperation } from "@/lib/v3/b2b";

/** Одна команда за раз: ошибка и отказ словами под кнопкой, после успеха страница перечитывается. */
export function useB2bCommand() {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  function run(
    operation: B2bOperation,
    payload: Record<string, unknown>,
    done?: (result: B2bCommandResult) => void,
    /** Отказ или ошибка ещё и тому, кто переживает перечитывание страницы. */
    failed?: (text: string) => void,
  ) {
    setMessage(null);
    const fail = (text: string) => { setMessage(text); failed?.(text); };
    startTransition(async () => {
      let response;
      try {
        response = await runB2bCommandAction({ operation, payload, requestId: crypto.randomUUID() });
      } catch (error) {
        unstable_rethrow(error);
        // Нет связи или сервер перезапускается: остаёмся на странице, набранное цело. Перечитывать нечем.
        fail(B2B_ERROR_LABELS.unavailable);
        return;
      }
      if (!response.ok) {
        fail(B2B_ERROR_LABELS[response.code] ?? B2B_ERROR_LABELS.unavailable);
        return;
      }
      const result = response.value;
      if (result.status === "refused") {
        fail(B2B_REFUSAL_LABELS[result.refusal ?? ""] ?? B2B_ERROR_LABELS.unavailable);
        router.refresh();
        return;
      }
      if (result.status === "duplicate") {
        fail(B2B_ERROR_LABELS.duplicate);
        return;
      }
      done?.(result);
      router.refresh();
    });
  }

  return { run, busy, message, setMessage };
}
