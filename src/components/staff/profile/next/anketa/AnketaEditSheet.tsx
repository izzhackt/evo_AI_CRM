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
import { dateWarning } from "@/lib/date-warnings";
import { reviewPlatformStudentProfileFieldAction } from "@/lib/platform-student-profile-field-actions";
import { fieldFormatIssue, PROFILE_FIELD_INPUT_MAX_LENGTH, type ProfileFieldKey } from "@/lib/student-profile-fields";
import { anketaChanges, anketaControl, anketaInputValue, anketaStored, saveAnketaChanges, type AnketaChange, type AnketaSaveOutcome, type AnketaSendResult } from "@/lib/v3/case-anketa-save";
import { studentProfileFieldActionMessage } from "@/lib/v3/wording";

import { profileFieldCommandValues } from "../../StudentProfileFields";

export type AnketaEditField = Readonly<{ key: ProfileFieldKey; label: string; value: string }>;
type Props = Readonly<{ caseId: string; revision: number; title: string; fields: readonly AnketaEditField[] }>;

/**
 * «Изменить» у раздела анкеты: поля раздела в панели и одно «Сохранить». Команда прежняя - по одному полю с версией
 * анкеты. Значения и версия берутся при открытии: чужая правка даст отказ «анкета изменилась», а не перезапишется.
 */
export function AnketaEditSheet({ caseId, revision, title, fields }: Props) {
  const router = useRouter();
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState({ revision, fields });
  const [typed, setTyped] = useState<Partial<Record<ProfileFieldKey, string>>>({});
  const [outcome, setOutcome] = useState<AnketaSaveOutcome | null>(null);
  const [pending, setPending] = useState(false);
  // Номер запроса держится, пока правка и версия те же: повтор после обрыва связи не пишет дважды.
  const requests = useRef(new Map<string, string>());
  const changes = anketaChanges(opened.fields, typed);
  const labels = (keys: readonly ProfileFieldKey[]) => keys.map((key) => opened.fields.find((field) => field.key === key)!.label).join(", ");

  function toggle(next: boolean) {
    if (pending) return;
    if (next) { setOpened({ revision, fields }); setTyped({}); setOutcome(null); }
    setOpen(next);
  }

  async function send(change: AnketaChange, expected: number): Promise<AnketaSendResult> {
    const key = JSON.stringify([change, expected]);
    const requestId = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, requestId);
    const form = new FormData();
    const values = profileFieldCommandValues({ studentCaseId: caseId, fieldKey: change.key, revision: expected, requestId, decision: change.decision });
    for (const [name, value] of Object.entries(values)) form.set(name, value);
    if (change.decision === "confirm") {
      form.set("value", change.value);
      form.set("source_version_id", "");
      form.set("source_page", "");
    }
    const result = await reviewPlatformStudentProfileFieldAction({ status: "idle", requestId, studentProfileId: null, profileRevision: null }, form);
    if (result.status === "request_conflict") requests.current.delete(key);
    if (result.status === "saved") return { status: "saved", revision: result.profileRevision! };
    return { status: result.status === "idle" ? "unavailable" : result.status };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changes.length === 0) { setOpen(false); return; }
    setPending(true);
    setOutcome(null);
    const result = await saveAnketaChanges(changes, opened.revision, send);
    setPending(false);
    if (!result.failed) { setOpen(false); router.refresh(); return; }
    // Сохранённое становится исходным: повторное «Сохранить» отправит только остальное.
    setOpened((current) => ({
      revision: result.revision,
      fields: current.fields.map((field) => result.saved.includes(field.key) ? { ...field, value: anketaStored(field.key, typed[field.key]!) } : field),
    }));
    setOutcome(result);
    router.refresh();
  }

  return (
    <Sheet open={open} onOpenChange={toggle}>
      <SheetTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={`Изменить: ${title}`} data-testid="v3-anketa-edit">
          <PencilIcon aria-hidden="true" />Изменить
        </Button>
      </SheetTrigger>
      <SheetContent data-testid="v3-anketa-edit-sheet" onInteractOutside={(event) => { if (changes.length > 0) event.preventDefault(); }}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">Исправьте поля и сохраните. Сохранённое значение отмечается проверенным.</SheetDescription>
        </SheetHeader>
        <form onSubmit={save} noValidate aria-busy={pending} className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-5 py-4">
            {opened.fields.map((field) => {
              const id = `${prefix}-${field.key}`;
              const initial = anketaInputValue(field.key, field.value);
              const current = typed[field.key] ?? initial;
              const change = changes.find((item) => item.key === field.key);
              const issue = change?.value ? fieldFormatIssue(field.key, change.value) : null;
              const hint = change?.decision === "clear" ? "Значение будет очищено." : issue;
              // Просроченный паспорт виден сразу, и у записанного раньше значения тоже. Не запрет: «Сохранить» работает.
              const warning = field.key === "passport_expiry_date" ? dateWarning(anketaStored(field.key, current), "passport") : null;
              const control = anketaControl(field.key, field.value);
              const shared = {
                id, name: field.key, value: current, disabled: pending,
                "aria-describedby": [hint ? `${id}-hint` : null, warning ? `${id}-warning` : null].filter(Boolean).join(" ") || undefined,
                onChange: (event: { target: { value: string } }) => setTyped((values) => ({ ...values, [field.key]: event.target.value })),
              };
              return (
                <div key={field.key} className="grid gap-1">
                  <Label htmlFor={id}>{field.label}</Label>
                  {control === "yesno" ? (
                    <NativeSelect {...shared}>
                      <option value="">Не указано</option>
                      <option value="Yes">Да</option>
                      <option value="No">Нет</option>
                      {/* Записанный прежде свободный текст виден и остаётся, пока человек не выберет другое. */}
                      {["", "Yes", "No"].includes(initial) ? null : <option value={initial}>{initial}</option>}
                    </NativeSelect>
                  ) : control === "long" ? (
                    <Textarea {...shared} rows={3} maxLength={PROFILE_FIELD_INPUT_MAX_LENGTH} autoComplete="off" />
                  ) : (
                    <Input {...shared} maxLength={PROFILE_FIELD_INPUT_MAX_LENGTH} autoComplete="off" />
                  )}
                  {hint ? <p id={`${id}-hint`} className="t-meta text-fg-2">{hint}</p> : null}
                  {warning ? <p id={`${id}-warning`} className="t-meta text-warn">{warning}</p> : null}
                </div>
              );
            })}
          </div>
          {outcome?.failed ? (
            <div role="alert" className="grid gap-1 px-5 pb-3 t-meta" data-testid="v3-anketa-save-failed">
              {outcome.saved.length > 0 ? <p className="text-fg">Сохранено: {labels(outcome.saved)}.</p> : null}
              <p className="text-danger">Не сохранено: {labels([outcome.failed.key])}. {studentProfileFieldActionMessage(outcome.failed.status)}</p>
              {outcome.unsent.length > 0 ? <p className="text-fg-2">Не отправлялись: {labels(outcome.unsent)}.</p> : null}
              {outcome.failed.status === "stale" ? <p className="text-fg-2">Закройте панель и откройте снова, чтобы увидеть актуальные значения.</p> : null}
            </div>
          ) : null}
          <SheetFooter>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => toggle(false)}>Отмена</Button>
            <Button type="submit" disabled={pending || changes.length === 0}>{pending ? "Сохраняем…" : "Сохранить"}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
