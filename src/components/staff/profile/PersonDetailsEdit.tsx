"use client";

import { PencilIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PERSON_CONTACT_REFUSALS, type PersonContact, type PersonContactResult, type PersonContactSubject } from "@/lib/person-contact-contract";
import { caseCostChange, type CaseCostReadResult, type CaseCostSaveStatus, type CaseServiceCost } from "@/lib/platform-case-cost-contract";
import { readCaseServiceCostAction, saveCaseServiceCostAction } from "@/lib/platform-case-agreement-actions";
import { LEAD_DIRECTIONS, PERSON_NAME_LIMIT } from "@/lib/platform-manual-lead-contract";
import { readPersonContactAction, updatePersonContactAction } from "@/lib/platform-person-contact-actions";
import { caseCostWords } from "@/lib/v3/wording";

import { CaseCostFields } from "./CaseCostFields";
import { contactChange, costRefusal, personDetailsOutcome } from "./person-details-save";

const refusalOf = (result: PersonContactResult) => (result.status === "ready" ? null : PERSON_CONTACT_REFUSALS[result.status]);

function Field({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <Label className="flex-col items-stretch gap-1.5">{label}{children}</Label>;
}

/** Один номер запроса, пока отправляется то же самое: повтор после обрыва не пишет дважды. */
function useRequestId() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return {
    reset: () => { last.current = null; },
    of: (body: FormData) => {
      const key = JSON.stringify([...body.entries()]);
      if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
      return last.current.id;
    },
  };
}

/**
 * «Изменить» в шапке карточки лида и студента и у контактов студента (просьба 23.12.2026): имя, телефон, почта, у лида — направление.
 * `link` — вид ссылки без значка, для строки «Контакты» в «Сведениях».
 * У дела здесь же «Стоимость договора» — тем, кто пишет в «Оплату» (владелец 29.12.2026). `cost` — вход из «Оплаты»:
 * его подпись на кнопке и фокус на сумме. Значения читаются при открытии.
 */
export function PersonDetailsEdit({ subject, id, className, link = false, cost: costTrigger }: Readonly<{
  subject: PersonContactSubject; id: string; className: string; link?: boolean; cost?: "edit" | "set";
}>) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [contact, setContact] = useState<PersonContact | null>(null);
  const [cost, setCost] = useState<CaseServiceCost | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const contactRequest = useRequestId();
  const costRequest = useRequestId();

  const readCost = () => subject === "case"
    ? readCaseServiceCostAction(id).catch((): CaseCostReadResult => ({ status: "unavailable" }))
    : Promise.resolve<CaseCostReadResult>({ status: "forbidden" });

  async function show() {
    setOpen(true);
    setLoading(true);
    setContact(null);
    setCost(null);
    setNote(null);
    setRefusal(null);
    contactRequest.reset();
    costRequest.reset();
    const [result, costResult] = await Promise.all([
      readPersonContactAction(subject, id).catch((): PersonContactResult => ({ status: "unavailable" })),
      readCost(),
    ]);
    const shownCost = costResult.status === "ready" && costResult.cost.available ? costResult.cost : null;
    setCost(shownCost);
    if (subject === "case" && costResult.status === "unavailable") setNote(caseCostWords.notLoaded);
    if (result.status === "ready") setContact(result.contact);
    // Тому, кому имя и контакты не доступны, остаётся одна стоимость.
    else if (!(result.status === "forbidden" && shownCost)) {
      setRefusal(result.status === "unavailable" ? "Не удалось загрузить данные. Закройте окно и откройте снова." : refusalOf(result));
    }
    setLoading(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
    const body = contact ? contactChange(contact, typed) : null;
    const change = cost ? caseCostChange(cost, String(typed.get("cost") ?? ""), String(typed.get("cost_currency") ?? "")) : null;
    // Неверная стоимость — не отправляется ничего: человек исправит и сохранит всё разом.
    const invalid = change ? costRefusal(change) : null;
    if (invalid) { setRefusal(invalid); return; }
    if (!body && change?.kind !== "save") { setOpen(false); return; }
    setPending(true);
    setRefusal(null);
    let contactResult: PersonContactResult | null = null;
    if (body) {
      body.set("request_id", contactRequest.of(body));
      body.set("subject", subject);
      body.set("subject_id", id);
      contactResult = await updatePersonContactAction(body).catch((): PersonContactResult => ({ status: "unavailable" }));
      if (contactResult.status === "ready") setContact(contactResult.contact);
    }
    let costStatus: CaseCostSaveStatus | null = null;
    if (cost && change?.kind === "save") {
      const costBody = new FormData();
      costBody.set("student_case_id", id);
      costBody.set("expected_revision", cost.revision);
      costBody.set("cost_minor", change.costMinor);
      costBody.set("currency", change.currency);
      costBody.set("request_id", costRequest.of(costBody));
      costStatus = (await saveCaseServiceCostAction(costBody).catch(() => ({ status: "unavailable" as const }))).status;
      // Принятую или устаревшую стоимость перечитываем: следующая правка идёт от новой версии.
      if (costStatus === "saved" || costStatus === "stale") {
        const fresh = await readCost();
        if (fresh.status === "ready") setCost(fresh.cost);
      }
    }
    setPending(false);
    const outcome = personDetailsOutcome(contactResult, costStatus);
    if (outcome.saved) router.refresh();
    if (outcome.done) setOpen(false);
    else setRefusal(outcome.message);
  }

  const word = costTrigger ? (costTrigger === "set" ? caseCostWords.set : caseCostWords.edit) : "Изменить";
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) void show(); else if (!pending) setOpen(false); }}>
      <DialogTrigger className={className} title={link ? "Изменить имя и контакты" : word}
        data-testid={costTrigger ? "v3-case-cost-edit" : link ? "v3-person-edit-contacts" : "v3-person-edit"}>
        {link || costTrigger ? word : <>
          <PencilIcon aria-hidden="true" className="size-[18px] shrink-0" />
          <span className="sr-only sm:not-sr-only">Изменить</span>
        </>}
      </DialogTrigger>
      <DialogContent className="max-w-md" data-testid="v3-person-edit-dialog">
        <DialogTitle className="t-record-title">{subject === "lead" ? "Данные лида" : "Данные студента"}</DialogTitle>
        <DialogDescription className="sr-only">Исправьте данные и сохраните.</DialogDescription>
        {loading ? <p role="status" className="t-body-compact text-fg-2">Загружаем…</p> : contact || cost ? (
          <form onSubmit={save} noValidate aria-busy={pending} className="grid gap-4">
            {contact ? <>
              <Field label="Имя"><Input name="name" defaultValue={contact.name} autoComplete="off" maxLength={PERSON_NAME_LIMIT} /></Field>
              {contact.hasContact ? <>
                <Field label={contact.otherPhone ? "Телефон клиента" : "Телефон"}><Input name="phone" type="tel" inputMode="tel" defaultValue={contact.phone ?? ""} autoComplete="off" placeholder="+996 555 123 456" /></Field>
                <Field label={contact.otherEmail ? "Почта клиента" : "Почта"}><Input name="email" type="email" inputMode="email" defaultValue={contact.email ?? ""} autoComplete="off" placeholder="name@example.com" /></Field>
              </> : null}
              {subject === "lead" ? (
                <Field label="Направление">
                  <NativeSelect name="direction" defaultValue={contact.direction ?? ""}>
                    <option value="">Не выбрано</option>
                    {Object.entries(LEAD_DIRECTIONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                  </NativeSelect>
                </Field>
              ) : null}
            </> : null}
            {cost ? <CaseCostFields key={cost.revision} cost={cost} focus={costTrigger !== undefined} /> : null}
            {note ? <p className="t-meta text-fg-2">{note}</p> : null}
            {refusal ? <p role="alert" className="t-meta text-danger">{refusal}</p> : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Отмена</Button>
              <Button type="submit" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
            </div>
          </form>
        ) : refusal ? <p role="alert" className="t-body-compact text-danger">{refusal}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
