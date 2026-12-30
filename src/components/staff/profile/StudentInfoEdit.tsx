"use client";

import { PencilIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { saveStudentInfoAction } from "@/lib/platform-student-info-actions";
import { STUDENT_INFO_REFUSALS, studentInfoChanges, type StudentInfoField, type StudentInfoResult } from "@/lib/student-info-contract";

type Props = Readonly<{ caseId: string; revision: number; title: string; fields: readonly StudentInfoField[]; /** Подпись кнопки, когда рядом две. */ text?: string }>;
type Refusal = Readonly<{ text: string; field: string | null }>;

function Control({ field, id, invalid }: Readonly<{ field: StudentInfoField; id: string; invalid: boolean }>) {
  const common = {
    id, name: field.key, defaultValue: field.value, "aria-invalid": invalid || undefined, "aria-describedby": invalid ? `${id}-error` : undefined,
  };
  if (field.kind === "select") {
    return (
      <NativeSelect {...common}>
        {field.required ? null : <option value="">Не выбрано</option>}
        {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </NativeSelect>
    );
  }
  const typing = { ...common, maxLength: field.maxLength, placeholder: field.placeholder, autoComplete: "off" };
  return field.kind === "long" ? <Textarea {...typing} rows={3} /> : <Input {...typing} type={field.kind ?? "text"} />;
}

/**
 * «Изменить» у раздела сведений студента (просьба 23.12.2026): все поля раздела в одной панели и одно «Сохранить».
 * Уходит только изменённое. Поля и версия берутся при открытии: обновление страницы под панелью не подменит набранное.
 */
export function StudentInfoEdit({ caseId, revision, title, fields, text }: Props) {
  const router = useRouter();
  const prefix = useId();
  const form = useRef<HTMLFormElement>(null);
  const last = useRef<{ key: string; id: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState({ revision, fields });
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [pending, setPending] = useState(false);

  function changes() {
    const typed = form.current ? new FormData(form.current) : null;
    return studentInfoChanges(opened.fields, (key) => (typed?.has(key) ? String(typed.get(key)) : null));
  }

  function toggle(next: boolean) {
    if (pending) return;
    if (next) { setOpened({ revision, fields }); setRefusal(null); last.current = null; }
    setOpen(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const changed = changes();
    if (Object.keys(changed).length === 0) { setOpen(false); return; }
    // Номер запроса держится, пока правки те же: повтор после обрыва связи не пишет дважды.
    const key = JSON.stringify(changed);
    if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
    setPending(true);
    setRefusal(null);
    const result = await saveStudentInfoAction({ caseId, requestId: last.current.id, revision: opened.revision, changes: changed })
      .catch((): StudentInfoResult => ({ status: "unavailable" }));
    setPending(false);
    if (result.status === "saved") { setOpen(false); router.refresh(); return; }
    const field = result.field && opened.fields.some((item) => item.key === result.field) ? result.field : null;
    setRefusal({ text: field ? "Проверьте это значение." : STUDENT_INFO_REFUSALS[result.status], field });
    if (field) {
      // Поле - в середину панели: иначе строка с ошибкой под ним остаётся за нижними кнопками.
      const control = document.getElementById(`${prefix}-${field}`);
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: "center" });
    }
    if (result.status === "stale") router.refresh();
  }

  return (
    <Sheet open={open} onOpenChange={toggle}>
      <SheetTrigger asChild>
        <Button type="button" variant="ghost" className="px-3" aria-label={`Изменить: ${title}`} data-testid="v3-student-info-edit">
          <PencilIcon aria-hidden="true" />
          <span className="hidden sm:inline">{text ?? "Изменить"}</span>
        </Button>
      </SheetTrigger>
      <SheetContent data-testid="v3-student-info-sheet" onInteractOutside={(event) => { if (Object.keys(changes()).length > 0) event.preventDefault(); }}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">Исправьте поля и сохраните.</SheetDescription>
        </SheetHeader>
        <form ref={form} onSubmit={save} noValidate aria-busy={pending} className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4">
            {opened.fields.map((field) => {
              const id = `${prefix}-${field.key}`;
              const invalid = refusal?.field === field.key;
              return (
                <div key={field.key} className="grid gap-1.5">
                  <Label htmlFor={id}>{field.label}</Label>
                  <Control field={field} id={id} invalid={invalid} />
                  {invalid ? <p id={`${id}-error`} role="alert" className="t-meta text-danger">{refusal?.text}</p> : null}
                </div>
              );
            })}
          </div>
          {refusal && !refusal.field ? <p role="alert" className="px-5 pb-3 t-meta text-danger">{refusal.text}</p> : null}
          <SheetFooter>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => toggle(false)}>Отмена</Button>
            <Button type="submit" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
