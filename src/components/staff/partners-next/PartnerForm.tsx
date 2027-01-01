"use client";

import { useRouter } from "next/navigation";

import { LEAVE_CONFIRM } from "@/components/staff/ai-agents/useDirtyGuard";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  B2B_CHANNEL_LABELS, B2B_CONTACT_CHANNELS, B2B_KIND_LABELS, B2B_KINDS, B2B_PRIORITIES, B2B_PRIORITY_LABELS,
  B2B_STAGE_LABELS, B2B_STAGES, type B2bPartner,
} from "@/lib/v3/b2b";

import { Field, filled, FormDialog } from "./FormDialog";

const TEXT_FIELDS = ["name", "kind", "city", "country", "website", "sourceUrl", "summary", "priority", "stage"] as const;

/** Новый партнёр или правка карточки. Пустое поле при правке — стереть значение. */
function payload(form: FormData, partner: B2bPartner | null) {
  const values = partner
    ? Object.fromEntries(TEXT_FIELDS.map((name) => [name, String(form.get(name) ?? "").trim()]))
    : filled(form, TEXT_FIELDS);
  const contact = filled(form, ["channel", "value"]);
  return partner
    ? { partnerId: partner.id, ...values }
    : { ...values, ...(contact.value ? { contacts: [contact] } : {}) };
}

export function PartnerForm({ trigger, partner }: Readonly<{ trigger: React.ReactNode; partner: B2bPartner | null }>) {
  const router = useRouter();
  return (
    <FormDialog trigger={trigger} title={partner ? "Изменить партнёра" : "Новый партнёр"} submit="Сохранить" operation="partner.save"
      payload={(form) => payload(form, partner)}
      // Новый партнёр открывается; после правки человек остаётся там, где был (в «О партнёре»).
      onDone={(result) => {
        if (partner || !result.partnerId) return;
        // Начатый под перепиской текст при переходе пропал бы: без согласия остаёмся, новый партнёр уже в списке.
        if (document.querySelector("form[data-unsaved]") && !window.confirm(LEAVE_CONFIRM)) return;
        router.push(`/partners?partner=${result.partnerId}`);
      }}>
      <Field id="b2b-name" label="Название"><Input id="b2b-name" name="name" required maxLength={200} defaultValue={partner?.name} /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="b2b-kind" label="Вид">
          <NativeSelect id="b2b-kind" name="kind" defaultValue={partner?.kind ?? "school"}>
            {B2B_KINDS.map((kind) => <option key={kind} value={kind}>{B2B_KIND_LABELS[kind]}</option>)}
          </NativeSelect>
        </Field>
        <Field id="b2b-city" label="Город"><Input id="b2b-city" name="city" maxLength={80} defaultValue={partner?.city ?? ""} /></Field>
        <Field id="b2b-country" label="Страна"><Input id="b2b-country" name="country" maxLength={80} defaultValue={partner?.country ?? ""} /></Field>
      </div>
      <Field id="b2b-website" label="Сайт"><Input id="b2b-website" name="website" inputMode="url" maxLength={500} defaultValue={partner?.website ?? ""} /></Field>
      <Field id="b2b-source" label="Где нашли (ссылка)">
        <Input id="b2b-source" name="sourceUrl" type="url" maxLength={1000} defaultValue={partner?.sourceUrl ?? ""} />
      </Field>
      <Field id="b2b-summary" label="Заметки об организации">
        <Textarea id="b2b-summary" name="summary" rows={3} maxLength={20000} className="max-h-60" defaultValue={partner?.summary ?? ""} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="b2b-priority" label="Важность">
          <NativeSelect id="b2b-priority" name="priority" defaultValue={partner?.priority ?? "normal"}>
            {B2B_PRIORITIES.map((value) => <option key={value} value={value}>{B2B_PRIORITY_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
        {partner ? (
          <Field id="b2b-stage" label="Этап">
            <NativeSelect id="b2b-stage" name="stage" defaultValue={partner.stage}>
              {B2B_STAGES.map((stage) => <option key={stage} value={stage}>{B2B_STAGE_LABELS[stage]}</option>)}
            </NativeSelect>
          </Field>
        ) : null}
      </div>
      {partner ? null : (
        <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
          <Field id="b2b-channel" label="Контакт">
            <NativeSelect id="b2b-channel" name="channel" defaultValue="email">
              {B2B_CONTACT_CHANNELS.map((channel) => <option key={channel} value={channel}>{B2B_CHANNEL_LABELS[channel]}</option>)}
            </NativeSelect>
          </Field>
          <Field id="b2b-value" label="Адрес, номер или ник"><Input id="b2b-value" name="value" maxLength={200} /></Field>
        </div>
      )}
    </FormDialog>
  );
}
