"use client";

import { startTransition, useActionState, useState } from "react";

import type { SpendFormState } from "@/lib/marketing-contract";
import { addMarketingSpendAction } from "@/lib/platform-marketing-actions";

export const SPEND_MESSAGES: Record<SpendFormState["status"], string> = {
  idle: "",
  saved: "Расход записан.",
  invalid: "Проверьте даты (не больше 366 дней), сумму и валюту.",
  forbidden: "Нет права на это действие. Обновите страницу.",
  request_conflict: "Этот запрос уже записан с другими данными. Проверьте расходы; если нужной записи нет, отправьте форму ещё раз.",
  unavailable: "Результат пока неизвестен. Данные остались в форме; безопасно повторите, не меняя их.",
};

/**
 * Запись расхода — общий ход для короткой формы «Что сделать» и полной панели: одно действие `addMarketingSpendAction`
 * и один порядок request_id (повтор при неизвестном результате идёт с прежним id, после записи и конфликта запроса — с новым).
 * Отправка не через `<form action>`: React 19 сбросил бы введённое после любого ответа.
 */
export function useSpendSubmit(requestId: string, onSaved?: () => void) {
  const [currentRequestId, setCurrentRequestId] = useState(requestId);
  const [state, action, pending] = useActionState(async (previous: SpendFormState, form: FormData): Promise<SpendFormState> => {
    try {
      const result = await addMarketingSpendAction(previous, form);
      if (result.status === "saved") onSaved?.();
      if (result.status === "saved" || result.status === "request_conflict") setCurrentRequestId(crypto.randomUUID());
      return result;
    } catch { return { ...previous, status: "unavailable" }; }
  }, { status: "idle", requestId } as SpendFormState);
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => action(form));
  };
  return { state, pending, currentRequestId, submit };
}

export const spendMessageTone = (status: SpendFormState["status"]) => (status === "saved" ? "text-fg-2" : "text-danger");
