"use client";

import { useEffect, useState } from "react";

import { DetailSheet } from "@/components/kit/DetailSheet";
import { PHONE_CALLS_URL, type PhoneCall } from "@/lib/v3/phone";
import { readPhoneLeadOwnersAction, type PhoneLeadOwner } from "@/lib/v3/phone-actions";

import { ManualLeadEditor } from "../ManualLeadForm";
import { usePhone } from "./PhoneProvider";

/**
 * «Создать лида» со звонка: та же форма и та же команда, что «Добавить лида» в «Заявках», с номером звонка и источником
 * «Звонок». После сохранения база привязывает звонок к новому лиду сама, по номеру: тогда у него есть заметка и итог.
 */
export function PhoneLeadSheet({ call, phone, onClose }: Readonly<{ call: PhoneCall; phone: string; onClose: () => void }>) {
  const context = usePhone();
  const [owners, setOwners] = useState<readonly PhoneLeadOwner[] | "failed" | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let current = true;
    readPhoneLeadOwnersAction().then((rows) => { if (current) setOwners(rows ?? "failed"); }, () => { if (current) setOwners("failed"); });
    return () => { current = false; };
  }, []);
  if (!context) return null;
  const link = async () => {
    try {
      await fetch(`${PHONE_CALLS_URL}/${call.callId}/link`, { method: "POST", cache: "no-store", credentials: "same-origin" });
    } catch { /* Имя появится и без привязки: телефон сверяет номер с базой при каждом чтении. */ }
    context.refresh();
  };
  return (
    <DetailSheet open onOpenChange={(open) => { if (!open) onClose(); }} title="Новый лид" description={`Звонок с номера ${phone}`}>
      {owners === null ? <p role="status" className="t-body-compact text-fg-2">Загружаем…</p>
        : owners === "failed" ? <p role="alert" className="t-body-compact text-fg-2">Список ответственных не загрузился, поэтому добавить лида сейчас нельзя. Закройте панель и повторите.</p>
        : owners.length === 0 ? <p role="alert" className="t-body-compact text-fg-2">Нет доступного ответственного. Проверьте доступ сотрудников в настройках команды.</p>
        : <ManualLeadEditor requestId={requestId} ownerId={context.ownMembershipId} owners={owners} prefill={{ phone, source: "phone_call" }}
            onClose={onClose} onSaved={() => void link()} />}
    </DetailSheet>
  );
}
