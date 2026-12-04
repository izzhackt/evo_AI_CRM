"use client";

import { useActionState, useState } from "react";

import { StatusBadge } from "@/components/kit";
import { DetailSheet } from "@/components/kit/DetailSheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addCaseTagAction, removeCaseTagAction, type CaseTagActionState } from "@/lib/case-tags-actions";
import { CASE_TAG_NAME_MAX, cleanCaseTagName, type CaseTag, type CaseTagOption } from "@/lib/case-tags-contract";

/** Входы раздела «Теги»: теги дела, список организации и можно ли менять (право `case.update.append` вне просмотра роли). */
export type CaseTagsInput = Readonly<{ studentCaseId: string; tags: readonly CaseTag[]; options: readonly CaseTagOption[]; canEdit: boolean }>;

const idle = (requestId: string): CaseTagActionState => ({ status: "idle", requestId, message: null, tag: null });

/**
 * «Теги» в «Сведениях» дела (04.12.2026): у китайских дел — контрагент (посредник до подачи), как тег в amoCRM. Строка — нейтральные
 * чипы с именами; «Изменить» открывает панель: теги организации строками-переключателями (нажатие ставит или снимает) и «Новый тег».
 * Новое имя, совпавшее со старым без учёта регистра, — тот же тег (так же решает база).
 */
export function CaseTags({ input, requestIds }: Readonly<{ input: CaseTagsInput; requestIds: Readonly<{ add: string; remove: string }> }>) {
  const [add, addAction, adding] = useActionState(addCaseTagAction, idle(requestIds.add));
  const [remove, removeAction, removing] = useActionState(removeCaseTagAction, idle(requestIds.remove));
  // Слова итога — только последнего действия.
  const [last, setLast] = useState<"add" | "remove" | null>(null);
  const on = new Set(input.tags.map((tag) => tag.id));
  const message = last === "add" ? add.message : last === "remove" ? remove.message : null;
  const chips = input.tags.length > 0
    ? <span className="flex flex-wrap gap-1" data-testid="v3-case-tags">{input.tags.map((tag) => <StatusBadge key={tag.id} label={tag.name} tone="neutral" />)}</span>
    : <span className="text-fg-3">Нет</span>;
  if (!input.canEdit) return chips;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {chips}
      <DetailSheet title="Теги дела" description="Контрагент или другая метка дела" trigger={(
        <Button type="button" variant="link" className="min-h-11 px-1 t-meta" data-testid="v3-case-tags-edit">Изменить</Button>
      )}>
        <div className="grid gap-4">
          {input.options.length > 0 ? (
            <ul className="grid gap-1" aria-label="Теги организации">
              {input.options.map((option) => {
                const checked = on.has(option.id);
                return (
                  <li key={option.id}>
                    <form action={checked ? removeAction : addAction} onSubmit={() => setLast(checked ? "remove" : "add")}>
                      <input type="hidden" name="student_case_id" value={input.studentCaseId} />
                      <input type="hidden" name="tag_id" value={option.id} />
                      {checked ? null : <input type="hidden" name="new_name" value="" />}
                      <input type="hidden" name="request_id" value={checked ? remove.requestId : add.requestId} />
                      <button type="submit" disabled={adding || removing}
                        className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-ctl px-3 text-start t-body-compact hover:bg-surface-2 disabled:text-fg-3 ${checked ? "font-semibold" : ""}`}>
                        <span className="min-w-0 truncate">{option.name}</span>
                        <span className="t-meta text-fg-2">{checked ? "Снять" : "Поставить"}</span>
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {/* Ключ — идентификатор запроса: после записи он новый, и поле открывается пустым; после отказа имя остаётся. */}
          <NewTagForm key={add.requestId} input={input} on={on} requestId={add.requestId} action={addAction} busy={adding}
            onSubmit={() => setLast("add")} />
          {message ? <p role="alert" className="t-body-compact text-danger">{message}</p> : null}
        </div>
      </DetailSheet>
    </span>
  );
}

function NewTagForm({ input, on, requestId, action, busy, onSubmit }: Readonly<{
  input: CaseTagsInput; on: ReadonlySet<string>; requestId: string; action: (form: FormData) => void; busy: boolean; onSubmit: () => void;
}>) {
  const [name, setName] = useState("");
  const clean = cleanCaseTagName(name);
  const existing = clean ? input.options.find((option) => option.name.toLocaleLowerCase("ru-RU") === clean.toLocaleLowerCase("ru-RU")) : undefined;
  return (
    <form action={action} className="grid gap-2" onSubmit={onSubmit}>
      <label className="t-caption text-fg-2" htmlFor="case-tag-new">Новый тег</label>
      <div className="flex gap-2">
        <Input id="case-tag-new" value={name} onChange={(event) => setName(event.target.value)} maxLength={CASE_TAG_NAME_MAX}
          autoComplete="off" placeholder="Имя контрагента" data-testid="v3-case-tags-new" />
        <input type="hidden" name="student_case_id" value={input.studentCaseId} />
        <input type="hidden" name="tag_id" value={existing?.id ?? ""} />
        <input type="hidden" name="new_name" value={existing ? "" : clean ?? ""} />
        <input type="hidden" name="request_id" value={requestId} />
        <Button type="submit" disabled={busy || clean === null || (existing !== undefined && on.has(existing.id))}>Добавить</Button>
      </div>
    </form>
  );
}
