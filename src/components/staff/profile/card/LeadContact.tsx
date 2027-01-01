import Link from "next/link";

import { Icon } from "@/components/icons";
import { HelpTip } from "@/components/kit/HelpTip";
import { storedPhoneText } from "@/lib/admissions-direct-student-contract";

import { DialButton } from "../../telephony/DialButton";
import { PersonDetailsEdit } from "../PersonDetailsEdit";

const QUIET = "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg";

/**
 * Телефон и почта лида. Номер — кнопка во всю ширину: с телефонией EVO звонит через ВАТС, без неё — обычная ссылка.
 * «Написать» остаётся только там, где чата на карточке нет (переписка дела); «Изменить» — тому, кто ведёт лид.
 */
export function LeadContact({ leadId, phone, email, dial, dialHint, writeHref, editable }: Readonly<{
  leadId: string;
  phone: string | null;
  email: string | null;
  /** «Позвонить» через ВАТС: null — телефонии нет, номер остаётся ссылкой `tel:`. */
  dial: Readonly<{ mapped: boolean }> | null;
  dialHint: string | null;
  writeHref: string | null;
  editable: boolean;
}>) {
  // Тем же видом, что в Inbox: «+996 700 12 46 64»; ссылка `tel:` берёт цифры записанного номера.
  const shown = storedPhoneText(phone);
  return (
    <div className="grid gap-1" data-testid="v3-lead-contact">
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1 [&>button]:w-full">
          {dial ? <DialButton leadId={leadId} mapped={dial.mapped} display={shown} />
            : phone ? (
              <a href={`tel:${phone.replace(/[^\d+]/gu, "")}`} className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-ctl border border-control-edge bg-surface px-3 t-label tabular-nums text-fg hover:bg-surface-2">
                <Icon name="phone" size={18} className="shrink-0 text-fg-3" />{shown}
              </a>
            ) : <p className="t-body-compact text-fg-2">Телефон не указан</p>}
        </div>
        {dial && dialHint ? <HelpTip label="Пояснение: набор номера">{dialHint}</HelpTip> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4">
        {/* С «Написать» почта занимает строку целиком: ссылки действий остаются рядом друг с другом. */}
        {email ? <a href={`mailto:${email}`} className={`flex min-h-11 min-w-0 items-center break-all t-body-compact text-fg underline-offset-4 hover:underline${writeHref ? " basis-full" : ""}`}>{email}</a> : null}
        {writeHref ? <Link href={writeHref} className={QUIET}>Написать</Link> : null}
        {editable ? <PersonDetailsEdit subject="lead" id={leadId} className={QUIET} link /> : null}
      </div>
    </div>
  );
}
