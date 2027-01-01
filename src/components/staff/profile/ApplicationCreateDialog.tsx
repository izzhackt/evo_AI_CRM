"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { btnCls, inputCls, fieldLabelCls } from "@/components/ui";
import {
  createPlatformUniversityApplicationAction,
  type PlatformUniversityApplicationActionState,
} from "@/lib/platform-admissions-actions";

import { ApplicationUniversitySelector } from "./ApplicationUniversitySelector";
import styles from "./ApplicationCreateDialog.module.css";
import {
  ApplicationCountryField,
  ApplicationDegreeField,
  PrimaryApplicationField,
  StateBanner,
  useCanonicalRefresh,
} from "./ProfileAdmissionsWorkspace";
import type { ProfileAdmissionsWorkspace } from "./types";
import { keepFormValues } from "@/components/staff/blocks/keep-form-values";

/**
 * OTH-4 («Куратор открывает дело → «Вузы и программы» → «Добавить вуз».
 * Небольшое окно поиска открывается поверх дела... программу указать сразу
 * либо позже... После добавления пользователь остаётся в карточке.»): a
 * small search dialog over the case, not the old bottom-of-page inline
 * `<details>`. `ApplicationUniversitySelector` is reused unchanged (same
 * catalog search + manual fallback); only its render location moved out of
 * ProfileAdmissionsWorkspace.tsx into this file.
 */
function ApplicationCreateForm({
  workspace,
  onSaved,
}: Readonly<{ workspace: ProfileAdmissionsWorkspace; onSaved: () => void }>) {
  const initialState: PlatformUniversityApplicationActionState = {
    status: "idle",
    requestId: workspace.requestIds.createApplication,
    universityApplicationId: null,
    version: null,
  };
  const [state, action, pending] = useActionState(
    createPlatformUniversityApplicationAction,
    initialState,
  );
  useCanonicalRefresh(state.status);
  const locked = pending || state.status === "saved" || state.status === "stale";

  useEffect(() => {
    if (state.status === "saved") onSaved();
  }, [state.status, onSaved]);

  return (
    <form ref={keepFormValues} action={action} className="space-y-3" aria-busy={pending} data-testid="v3-application-create">
      <input type="hidden" name="student_case_id" value={workspace.studentCaseId} />
      <input type="hidden" name="request_id" value={state.requestId} />
      <input type="hidden" name="expected_version" value="0" />
      {/* Unified workflow S4 (plan §11), kept by OTH-4: no submission-status
          editing here — a newly added university/program is simply "being
          considered" (docs/archive/plans/2026-09-19-other-fable-plan.md §«Uni &
          knowledge base»: «Добавленный вуз означает «рассматриваем»»). The
          status column stays a required DB field, so a fixed default is
          still submitted, just never as a visible picker here — marking the
          actual submission is ApplicationStatusForm's separate job
          (ProfileAdmissionsWorkspace.tsx, «Отметить статус»). */}
      <input type="hidden" name="status" value="preparation" />
      <fieldset disabled={locked} className="grid gap-3">
        <ApplicationUniversitySelector key={workspace.studentCaseId} defaultManual />
        <label>
          <span className={fieldLabelCls}>Программа</span>
          <input name="program_name" maxLength={300} className={inputCls} />
          <span className="mt-1 block text-xs text-fg-3">Можно указать позже.</span>
        </label>
        <PrimaryApplicationField defaultChecked={false} />
        <details className="group">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-nav t-label text-fg-2 hover:text-fg [&::-webkit-details-marker]:hidden">
            Дополнительно
            <Icon name="chevron-down" size={18} className="shrink-0 text-fg-3 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="mt-3 grid gap-3">
            <label>
              <span className={fieldLabelCls}>Срок подачи</span>
              <input name="university_deadline_on" type="date" className={inputCls} />
            </label>
            <ApplicationCountryField />
            <ApplicationDegreeField />
            <label>
              <span className={fieldLabelCls}>Ссылка или номер подтверждения</span>
              <input name="evidence_reference" maxLength={1000} className={inputCls} />
            </label>
            <label>
              <span className={fieldLabelCls}>Заметка</span>
              <textarea name="note" rows={2} maxLength={1000} className={inputCls} />
            </label>
          </div>
        </details>
        <button type="submit" className={btnCls} disabled={locked}>
          {pending ? "Добавляем…" : "Добавить"}
        </button>
      </fieldset>
      <StateBanner status={state.status} />
    </form>
  );
}

function ApplicationCreateDialogBody({
  workspace,
  onClose,
}: Readonly<{ workspace: ProfileAdmissionsWorkspace; onClose: () => void }>) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();

    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      data-testid="v3-application-create-dialog"
    >
      <div className={styles.layout}>
        <header className={styles.header}>
          <h2 id={titleId}>Добавить вуз</h2>
          <button type="button" aria-label="Закрыть" className="grid size-11 shrink-0 place-items-center rounded-nav text-fg-2 hover:bg-surface-2 hover:text-fg" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className={styles.body}>
          <ApplicationCreateForm workspace={workspace} onSaved={onClose} />
        </div>
      </div>
    </dialog>
  );
}

/**
 * Launcher + the small dialog it opens (see file header). Э8.2: на
 * «Вузах и программах» одна кнопка добавления — «+ Вуз из каталога»; ручной
 * ввод — тихая ссылка «Добавить вручную» (каталог покрывает шесть стран).
 * Окно так и открывается — с включённым «Ввести вручную»; связь с
 * университетом каталога остаётся снятием флажка.
 */
export function ApplicationCreateDialog({
  workspace,
}: Readonly<{ workspace: ProfileAdmissionsWorkspace }>) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg"
        aria-haspopup="dialog"
        data-testid="v3-application-create-launcher"
        onClick={(event) => {
          event.currentTarget.focus();
          setOpen(true);
        }}
      >
        Добавить вручную
      </button>
      {open ? (
        <ApplicationCreateDialogBody workspace={workspace} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
