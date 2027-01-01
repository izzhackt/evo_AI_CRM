"use client";
import { createContext, startTransition, useActionState, useContext, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@/components/icons";
import { btnCls } from "@/components/ui";
import { ManualLeadFields, type ManualLeadPrefill } from "@/components/staff/ManualLeadFields";
import { ManualLeadOutcome } from "@/components/staff/ManualLeadOutcome";
import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { createManualLeadAction } from "@/lib/platform-manual-lead-actions";
import type { ManualLeadState } from "@/lib/platform-manual-lead-contract";
import { MANUAL_LEAD_FIELDS, manualLeadProblems, type ManualLeadProblems } from "@/lib/platform-manual-lead-fields";

type DisclosureState = Readonly<{ open: boolean; toggle: () => void }>;
const ManualLeadDisclosureContext = createContext<DisclosureState | null>(null);

/**
 * Общее состояние открытия для кнопки в шапке экрана (`ManualLeadTrigger`,
 * действие `PartShell`) и панели формы ниже (`ManualLeadForm`, в содержимом
 * страницы) — один главный вход, а не собственная кнопка внутри списка.
 */
export function ManualLeadDisclosure({ children }: Readonly<{ children: React.ReactNode }>) {
  const [open, setOpen] = useState(false);
  return (
    <ManualLeadDisclosureContext.Provider value={{ open, toggle: () => setOpen((value) => !value) }}>
      {children}
    </ManualLeadDisclosureContext.Provider>
  );
}

function useManualLeadDisclosure(): DisclosureState {
  const ctx = useContext(ManualLeadDisclosureContext);
  if (!ctx) throw new Error("ManualLeadTrigger/ManualLeadForm requires ManualLeadDisclosure");
  return ctx;
}

/**
 * `quiet` — второй вход в ту же форму (пустые «Заявки», Э3): тихая ссылка,
 * потому что сплошной красный у страницы один — кнопка в шапке.
 */
export function ManualLeadTrigger({ quiet = false, compact = false }: Readonly<{ quiet?: boolean; compact?: boolean }>) {
  const { open, toggle } = useManualLeadDisclosure();
  if (compact) {
    // Уже 40rem области (телефон) — квадрат 44 px со знаком «+» в строке заголовка, а не красная полоса на всю строку
    // (15.11.2026: кнопка во всю строку была слишком крупной); имя для читалки и подсказка — «Добавить лида». Шире — прежняя кнопка со словами.
    return (
      <button type="button" aria-expanded={open} aria-controls="manual-lead-panel" onClick={toggle} title="Добавить лида"
        className={`${btnCls} @max-[40rem]:w-11 @max-[40rem]:justify-center @max-[40rem]:px-0`}>
        <Icon name="plus" size={20} className="@min-[40rem]:hidden" />
        <span className="@max-[40rem]:sr-only">Добавить лида</span>
      </button>
    );
  }
  return (
    <button type="button" aria-expanded={open} aria-controls="manual-lead-panel" onClick={toggle}
      className={quiet ? "inline-flex min-h-11 items-center t-label text-fg-2 underline underline-offset-4 hover:text-fg" : btnCls}>
      Добавить лида
    </button>
  );
}

/**
 * «Отмена» и «Закрыть» убирают панель вместе с кнопкой, на которой стоял фокус: возвращаем его на
 * видимую кнопку «Добавить лида», иначе клавиатура теряет место и фокус падает в начало страницы.
 */
function focusManualLeadTrigger() {
  const triggers = Array.from(document.querySelectorAll<HTMLElement>('[aria-controls="manual-lead-panel"]'));
  (triggers.find((trigger) => trigger.getClientRects().length > 0) ?? triggers[0])?.focus();
}

/**
 * `owners: null` — список ответственных не прочитан (сбой чтения): панель
 * вместо полей говорит, что список не загрузился, а не «нет доступного
 * ответственного» — это была бы неправда о доступе сотрудников.
 */
export function ManualLeadForm(props: Readonly<{ requestId: string; ownerId: string; owners: readonly Readonly<{ id: string; displayName: string }>[] | null }>) {
  const { open, toggle } = useManualLeadDisclosure();
  const [requestId, setRequestId] = useState(props.requestId);
  // Закрытая панель отдаёт идентификатор запроса: сохранённый лид уже занял его, и новое открытие
  // с другими данными получило бы `request_conflict`. Так же и при закрытии кнопкой в шапке.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) setRequestId(crypto.randomUUID());
  }
  if (!open) return null;
  return (
    <div id="manual-lead-panel" className="mt-5 rounded-card border border-border bg-surface p-4">
      {props.owners === null
        ? <p role="status" className="t-body-compact text-fg-2">Список ответственных не загрузился, поэтому добавить лида сейчас нельзя. Обновите страницу.</p>
        : props.owners.length ? <ManualLeadEditor key={requestId} {...props} owners={props.owners} requestId={requestId} onAnother={() => setRequestId(crypto.randomUUID())} onClose={() => { focusManualLeadTrigger(); toggle(); }} />
        : <p role="status" className="t-body-compact text-fg-2">Нет доступного ответственного. Лида можно назначить активному администратору или сотруднику продаж. Проверьте доступ сотрудников в настройках команды и обновите страницу.</p>}
    </div>
  );
}

/** Ошибки введённого. Недописанную дату браузер отдаёт пустой строкой: её видно только по `badInput`. */
function formProblems(form: HTMLFormElement): ManualLeadProblems {
  const found = manualLeadProblems(new FormData(form));
  if ((form.elements.namedItem("due_date") as HTMLInputElement | null)?.validity.badInput) found.due_date = "Проверьте дату";
  return found;
}

/** `prefill` — лид по звонку (телефон сотрудника): номер и источник известны, «Добавить ещё одного» там не нужно (`onAnother` нет). */
export function ManualLeadEditor({ requestId, ownerId, owners, onAnother, onClose, onSaved, prefill }: Readonly<{
  requestId: string; ownerId: string; owners: readonly Readonly<{ id: string; displayName: string }>[];
  onAnother?: () => void; onClose: () => void; onSaved?: (leadId: string | null) => void;
  prefill?: ManualLeadPrefill;
}>) {
  const frozen = useRef<FormData | null>(null);
  const [currentRequestId, setCurrentRequestId] = useState(requestId);
  // Ошибки по полям появляются после «Сохранить» и уходят, когда поле исправлено.
  const [problems, setProblems] = useState<ManualLeadProblems>({});
  const [channelUnknown, setChannelUnknown] = useState(false);
  const idPrefix = useId();
  const [state, action, pending] = useActionState(async (previous: ManualLeadState, form: FormData): Promise<ManualLeadState> => {
    const submitted = frozen.current ?? form;
    frozen.current = submitted;
    try {
      const result = await createManualLeadAction(previous, submitted);
      if (result.status !== "unavailable") frozen.current = null;
      if (result.status === "saved" || result.status === "duplicate") onSaved?.(result.leadId);
      return result;
    } catch { return { ...previous, status: "unavailable" }; }
  }, { status: "idle", requestId, leadId: null } as ManualLeadState);
  const locked = pending || ["saved", "unavailable"].includes(state.status)
    || (state.status === "request_conflict" && currentRequestId === state.requestId);

  // Не `<form action>`: тогда React после ответа сам очистил бы поля.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // «Повторить тот же запрос» отправляет замороженный ввод: поля заперты, проверять нечего.
    if (!frozen.current) {
      const found = formProblems(form);
      flushSync(() => setProblems(found));
      const first = MANUAL_LEAD_FIELDS.find((field) => found[field]);
      if (first) {
        const control = form.elements.namedItem(first) as HTMLElement;
        control.closest("details")?.setAttribute("open", "");
        control.focus();
        return;
      }
    }
    const data = new FormData(form);
    startTransition(() => action(data));
  }

  function changed(event: FormEvent<HTMLFormElement>) {
    const target = event.target as HTMLSelectElement;
    if (target.name === "channel") setChannelUnknown(target.value === "unknown");
    const current = formProblems(event.currentTarget);
    setProblems((shown) => Object.fromEntries(MANUAL_LEAD_FIELDS.flatMap((field) => (shown[field] && current[field] ? [[field, current[field]]] : []))));
  }

  return <form onSubmit={submit} onChange={changed} noValidate className="max-w-3xl space-y-4" aria-busy={pending}>
    <input type="hidden" name="request_id" value={currentRequestId} />
    <fieldset disabled={locked} className="space-y-4">
      <ManualLeadFields idPrefix={idPrefix} problems={problems} ownerId={ownerId} owners={owners} channelUnknown={channelUnknown} prefill={prefill} />
    </fieldset>
    {/* Вне `fieldset`: «Закрыть» нужен и после сохранения, когда поля уже заблокированы. */}
    <div className="flex flex-wrap items-center gap-3">
      <button className={QUEUE_CONFIRM} disabled={locked}>{pending ? "Сохраняем…" : "Сохранить лида"}</button>
      <button type="button" className={QUEUE_SECONDARY} disabled={pending} onClick={onClose}>{state.status === "saved" ? "Закрыть" : "Отмена"}</button>
    </div>
    <ManualLeadOutcome state={state} pending={pending} conflictUnchecked={currentRequestId === state.requestId}
      onAnother={onAnother} onContinue={() => setCurrentRequestId(crypto.randomUUID())} />
  </form>;
}
