"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { saveLeadSaleConditionsGroupAction, type SaveLeadSaleConditionsActionState } from "@/lib/platform-sales-actions";
import type { LeadSaleConditionsGroup } from "@/lib/lead-sale-conditions-contract";

import { dirtyGroups, groupPayload, type LeadFieldValues } from "./lead-fields";

export const SAVE_ERRORS: Record<Exclude<SaveLeadSaleConditionsActionState["status"], "idle" | "saved">, string> = {
  invalid: "Не сохранено: одно из значений не подходит. Проверьте поля.",
  forbidden: "Нет доступа к этому действию.",
  stale: "Данные изменил другой сотрудник. Обновите карточку: несохранённое пропадёт.",
  request_conflict: "Этот запрос уже использован. Обновите карточку.",
  unavailable: "Сохранение не подтверждено. Проверьте подключение и повторите.",
};

/**
 * Одна кнопка «Сохранить» на карточке: изменённые группы уходят по очереди прежней командой. Ревизия строки общая, поэтому
 * каждая следующая берёт ревизию из квитанции предыдущей. Повтор тех же значений идёт с тем же номером запроса.
 */
export function useSaveLeadFields(leadId: string, initialRevision: number) {
  const router = useRouter();
  const revision = useRef(String(initialRevision));
  const requests = useRef(new Map<string, string>());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<keyof typeof SAVE_ERRORS | null>(null);

  async function send(group: LeadSaleConditionsGroup, values: LeadFieldValues) {
    const payload = groupPayload(group, values);
    const key = JSON.stringify([group, revision.current, payload]);
    const requestId = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, requestId);
    const form = new FormData();
    for (const [name, value] of Object.entries({ lead_id: leadId, expected_revision: revision.current, request_id: requestId, field_group: group, ...payload })) {
      form.set(name, value);
    }
    return saveLeadSaleConditionsGroupAction({ status: "idle", requestId, leadId, revision: null }, form)
      .catch((): SaveLeadSaleConditionsActionState => ({ status: "unavailable", requestId, leadId, revision: null }));
  }

  /** Возвращает то, что записано: по группам, до первой неудачи. */
  async function save(saved: LeadFieldValues, values: LeadFieldValues): Promise<LeadFieldValues> {
    setPending(true);
    setError(null);
    let written = saved;
    for (const group of dirtyGroups(saved, values)) {
      const result = await send(group, values);
      if (result.status !== "saved" || result.revision === null) {
        setError(result.status === "saved" || result.status === "idle" ? "unavailable" : result.status);
        break;
      }
      revision.current = result.revision;
      const keys = Object.keys(groupPayload(group, values));
      written = { ...written, ...Object.fromEntries(keys.filter((name) => !name.endsWith("_minor")).map((name) => [name, values[name] ?? ""])) };
    }
    setPending(false);
    router.refresh();
    return written;
  }

  return { save, pending, error };
}
