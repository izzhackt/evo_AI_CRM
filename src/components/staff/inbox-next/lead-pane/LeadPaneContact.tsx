"use client";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { LEAD_CHANNELS, type LeadChannel } from "@/lib/lead-channel-contract";
import { leadContactRefusal } from "@/lib/lead-contact-contract";
import { LEAD_DIRECTIONS } from "@/lib/platform-manual-lead-contract";
import { setLeadDirectionAction, setLeadPhoneAction } from "@/lib/platform-lead-contact-actions";
import { correctLeadChannelAction } from "@/lib/platform-lead-channel-actions";
import type { InboxLeadPaneData, LeadDirectionCode, LeadPaneRow } from "@/lib/v3/inbox-lead-pane";

import { LeadPaneInlineEdit } from "./LeadPaneInlineEdit";

const CHANNEL_REFUSALS = {
  invalid: "Выберите канал из списка.",
  forbidden: "Нет права менять этого лида.",
  request_conflict: "Этот запрос уже был отправлен с другим выбором. Повторите правку.",
  unavailable: "Не удалось сохранить. Повторите позже.",
} as const;

const idle = (requestId: string) => ({ status: "idle" as const, requestId, value: null });

/** Телефон, направление, «Откуда узнал» (правятся на месте) и ответственный (только слово). Запись — действия сервера. */
export function LeadPaneContact({ data, rows, onChange }: Readonly<{
  data: InboxLeadPaneData;
  rows: readonly LeadPaneRow[];
  onChange: (patch: Partial<InboxLeadPaneData>) => void;
}>) {
  return (
    <dl className="divide-y divide-border">
      {rows.map((row) => {
        if (row.key === "phone") {
          return (
            <LeadPaneInlineEdit key={row.key} label={row.label} value={row.value} editable={row.editable} testId="v3-lead-pane-phone"
              fields={<Input name="phone" type="tel" inputMode="tel" autoComplete="off" defaultValue={data.phone ?? ""} placeholder="+996 555 123 456" aria-label="Телефон" />}
              submit={async (form, requestId) => {
                const body = new FormData();
                body.set("request_id", requestId); body.set("lead_id", data.leadId);
                body.set("expected_phone", data.phone ?? ""); body.set("phone", String(form.get("phone") ?? ""));
                const result = await setLeadPhoneAction(idle(requestId), body);
                if (result.status === "saved" && result.value) { onChange({ phone: result.value }); return null; }
                return leadContactRefusal(result.status) ?? "Не удалось сохранить. Повторите позже.";
              }} />
          );
        }
        if (row.key === "direction") {
          return (
            <LeadPaneInlineEdit key={row.key} label={row.label} value={row.value} editable={row.editable} testId="v3-lead-pane-direction"
              fields={(
                <NativeSelect name="direction" defaultValue={data.direction ?? ""} aria-label="Направление">
                  <option value="">Не выбрано</option>
                  {Object.entries(LEAD_DIRECTIONS).map(([code, word]) => <option key={code} value={code}>{word}</option>)}
                </NativeSelect>
              )}
              submit={async (form, requestId) => {
                const body = new FormData();
                const next = String(form.get("direction") ?? "");
                body.set("request_id", requestId); body.set("lead_id", data.leadId);
                body.set("expected_direction", data.direction ?? ""); body.set("direction", next);
                const result = await setLeadDirectionAction(idle(requestId), body);
                if (result.status !== "saved") return leadContactRefusal(result.status) ?? "Не удалось сохранить. Повторите позже.";
                onChange({ direction: (result.value as LeadDirectionCode | null) ?? null });
                return null;
              }} />
          );
        }
        if (row.key === "source") {
          return (
            <LeadPaneInlineEdit key={row.key} label={row.label} value={row.value} editable={row.editable} addLabel="Указать" testId="v3-lead-pane-source"
              fields={(
                <NativeSelect name="channel" defaultValue={data.channel?.channel ?? "unknown"} aria-label="Откуда узнал">
                  {Object.entries(LEAD_CHANNELS).map(([code, word]) => <option key={code} value={code}>{word}</option>)}
                </NativeSelect>
              )}
              submit={async (form, requestId) => {
                const body = new FormData();
                body.set("request_id", requestId); body.set("lead_id", data.leadId); body.set("channel", String(form.get("channel") ?? "") as LeadChannel);
                const result = await correctLeadChannelAction({ status: "idle", requestId, read: null }, body);
                if (result.status === "saved" && result.read) { onChange({ channel: result.read }); return null; }
                return result.status === "idle" || result.status === "saved" ? CHANNEL_REFUSALS.unavailable : CHANNEL_REFUSALS[result.status];
              }} />
          );
        }
        return <LeadPaneInlineEdit key={row.key} label={row.label} value={row.value} editable={false} fields={null} submit={async () => null} />;
      })}
    </dl>
  );
}
