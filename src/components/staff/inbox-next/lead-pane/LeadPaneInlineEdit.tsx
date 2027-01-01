"use client";

import { PencilIcon } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { SaveConfirm, useSaveConfirm } from "@/components/staff/blocks/SaveConfirm";
import { Button } from "@/components/ui/button";

/**
 * Одна строка панели лида с правкой на месте (решение владельца 11.12.2026): подпись и значение; щелчок по значению
 * открывает маленькое поле с «Сохранить» и «Отмена». Поля — обычные неуправляемые (`name` → `FormData`); запись и слова
 * отказа даёт `submit`: null — записано, строка — отказ словами, он остаётся под полем, поле не закрывается.
 * Номер запроса держится, пока поля те же: повтор после обрыва — тот же запрос (идемпотентность), другое значение — новый.
 * `question` — переспросить перед записью (`useSaveConfirm`): вопрос по полям или null.
 */
export function LeadPaneInlineEdit({ label, value, editable, fields, submit, question, addLabel = "Добавить", testId }: Readonly<{
  label: string;
  value: string | null;
  editable: boolean;
  fields: ReactNode;
  submit: (form: FormData, requestId: string) => Promise<string | null>;
  question?: (form: FormData) => string | null;
  addLabel?: string;
  testId?: string;
}>) {
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const last = useRef<{ key: string; id: string } | null>(null);
  const confirm = useSaveConfirm(question ?? (() => null));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (!confirm.guard(event)) return;
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const key = JSON.stringify([...form.entries()]);
    if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
    setPending(true);
    setRefusal(null);
    let outcome: string | null;
    try { outcome = await submit(form, last.current.id); } catch { outcome = "Не удалось сохранить. Повторите позже."; }
    setPending(false);
    if (outcome === null) { last.current = null; setEditing(false); } else setRefusal(outcome);
  }

  return (
    <div className="min-w-0 py-1.5" data-testid={testId} data-row={label}>
      <dt className="t-meta text-fg-2">{label}</dt>
      {editing ? (
        <dd>
          <form onSubmit={onSubmit} onChange={confirm.cancel} aria-busy={pending} className="mt-1 space-y-2">
            {fields}
            {refusal ? <p role="alert" className="t-meta text-danger">{refusal}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="outline" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
              <Button type="button" variant="ghost" disabled={pending} onClick={() => { setEditing(false); setRefusal(null); confirm.cancel(); }}>Отмена</Button>
            </div>
            <SaveConfirm asked={confirm.asked} yesRef={confirm.yes} onCancel={confirm.cancel} disabled={pending} />
          </form>
        </dd>
      ) : (
        <dd className="min-w-0 break-words t-body-compact text-fg">
          {editable ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              title={`Изменить: ${label.toLowerCase()}`}
              className="-mx-1.5 inline-flex min-h-11 max-w-full items-center gap-2 rounded-nav px-1.5 text-start hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {value ?? <span className="text-fg-2 underline underline-offset-4">{addLabel}</span>}
              {value ? <PencilIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" /> : null}
            </button>
          ) : value}
        </dd>
      )}
    </div>
  );
}
