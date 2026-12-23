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
import { LEAD_DIRECTIONS } from "@/lib/platform-manual-lead-contract";
import { readPersonContactAction, updatePersonContactAction } from "@/lib/platform-person-contact-actions";

const KEYS = ["name", "phone", "email", "direction"] as const;
const refusalOf = (result: PersonContactResult) => (result.status === "ready" ? null : PERSON_CONTACT_REFUSALS[result.status]);

function Field({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <Label className="flex-col items-stretch gap-1.5">{label}{children}</Label>;
}

/**
 * «Изменить» в шапке карточки лида и студента и у контактов студента (просьба 23.12.2026): имя, телефон, почта, у лида — направление.
 * `link` — вид ссылки без значка, для строки «Контакты» в «Сведениях».
 * Значения читаются при открытии. Номер запроса держится, пока поля те же: повтор после обрыва не пишет дважды.
 */
export function PersonDetailsEdit({ subject, id, className, link = false }: Readonly<{ subject: PersonContactSubject; id: string; className: string; link?: boolean }>) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [contact, setContact] = useState<PersonContact | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const last = useRef<{ key: string; id: string } | null>(null);

  async function show() {
    setOpen(true);
    setContact(null);
    setRefusal(null);
    last.current = null;
    const result = await readPersonContactAction(subject, id).catch((): PersonContactResult => ({ status: "unavailable" }));
    if (result.status === "ready") setContact(result.contact);
    else setRefusal(result.status === "unavailable" ? "Не удалось загрузить данные. Закройте окно и откройте снова." : refusalOf(result));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact) return;
    const typed = new FormData(event.currentTarget);
    const body = new FormData();
    for (const key of KEYS) {
      const before = contact[key] ?? "";
      body.set(`expected_${key}`, before);
      // Поля, которого в окне нет (направление у студента, контакты без клиента), правка не меняет.
      body.set(key, typed.has(key) ? String(typed.get(key)) : before);
    }
    if (KEYS.every((key) => String(body.get(key)).trim() === String(body.get(`expected_${key}`)).trim())) { setOpen(false); return; }
    const key = JSON.stringify([...body.entries()]);
    if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
    body.set("request_id", last.current.id);
    body.set("subject", subject);
    body.set("subject_id", id);
    setPending(true);
    setRefusal(null);
    const result = await updatePersonContactAction(body).catch((): PersonContactResult => ({ status: "unavailable" }));
    setPending(false);
    if (result.status !== "ready") { setRefusal(refusalOf(result)); return; }
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) void show(); else if (!pending) setOpen(false); }}>
      <DialogTrigger className={className} title={link ? "Изменить имя и контакты" : "Изменить"} data-testid={link ? "v3-person-edit-contacts" : "v3-person-edit"}>
        {link ? "Изменить" : <>
          <PencilIcon aria-hidden="true" className="size-[18px] shrink-0" />
          <span className="sr-only sm:not-sr-only">Изменить</span>
        </>}
      </DialogTrigger>
      <DialogContent className="max-w-md" data-testid="v3-person-edit-dialog">
        <DialogTitle className="t-record-title">{subject === "lead" ? "Данные лида" : "Данные студента"}</DialogTitle>
        <DialogDescription className="sr-only">Исправьте данные и сохраните.</DialogDescription>
        {contact ? (
          <form onSubmit={save} noValidate aria-busy={pending} className="grid gap-4">
            <Field label="Имя"><Input name="name" defaultValue={contact.name} autoComplete="off" maxLength={160} /></Field>
            {contact.hasContact ? <>
              <Field label={contact.otherPhone ? "Телефон клиента" : "Телефон"}><Input name="phone" type="tel" inputMode="tel" defaultValue={contact.phone ?? ""} autoComplete="off" placeholder="+996 555 123 456" /></Field>
              <Field label={contact.otherEmail ? "Почта клиента" : "Почта"}><Input name="email" type="email" inputMode="email" defaultValue={contact.email ?? ""} autoComplete="off" placeholder="name@example.com" /></Field>
            </> : null}
            {subject === "lead" ? (
              <Field label="Направление">
                <NativeSelect name="direction" defaultValue={contact.direction ?? ""}>
                  <option value="">Не выбрано</option>
                  {Object.entries(LEAD_DIRECTIONS).map(([code, word]) => <option key={code} value={code}>{word}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
            {refusal ? <p role="alert" className="t-meta text-danger">{refusal}</p> : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Отмена</Button>
              <Button type="submit" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
            </div>
          </form>
        ) : refusal ? <p role="alert" className="t-body-compact text-danger">{refusal}</p>
          : <p role="status" className="t-body-compact text-fg-2">Загружаем…</p>}
      </DialogContent>
    </Dialog>
  );
}
