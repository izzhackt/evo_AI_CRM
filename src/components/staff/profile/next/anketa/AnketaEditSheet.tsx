"use client";

import { PencilIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { reviewPlatformStudentProfileFieldAction } from "@/lib/platform-student-profile-field-actions";
import { fieldFormatIssue, PROFILE_FIELD_INPUT_MAX_LENGTH, type ProfileFieldKey } from "@/lib/student-profile-fields";
import { anketaChanges, saveAnketaChanges, type AnketaChange, type AnketaSaveOutcome, type AnketaSendResult } from "@/lib/v3/case-anketa-save";
import { studentProfileFieldActionMessage } from "@/lib/v3/wording";

import { profileFieldCommandValues } from "../../StudentProfileFields";

export type AnketaEditField = Readonly<{ key: ProfileFieldKey; label: string; value: string; long: boolean }>;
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
      fields: current.fields.map((field) => result.saved.includes(field.key) ? { ...field, value: typed[field.key]!.trim() } : field),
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
              const current = typed[field.key] ?? field.value;
              const changed = current.trim() !== field.value.trim();
              const issue = changed && current.trim() ? fieldFormatIssue(field.key, current) : null;
              const hint = changed && !current.trim() ? "Значение будет очищено." : issue;
              return (
                <div key={field.key} className="grid gap-1">
                  <Label htmlFor={id}>{field.label}</Label>
                  <Textarea id={id} name={field.key} rows={field.long ? 3 : 1} value={current} disabled={pending} maxLength={PROFILE_FIELD_INPUT_MAX_LENGTH}
                    autoComplete="off" className="min-h-10" aria-describedby={hint ? `${id}-hint` : undefined}
                    onChange={(event) => setTyped((values) => ({ ...values, [field.key]: event.target.value }))} />
                  {hint ? <p id={`${id}-hint`} className="t-meta text-fg-2">{hint}</p> : null}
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
