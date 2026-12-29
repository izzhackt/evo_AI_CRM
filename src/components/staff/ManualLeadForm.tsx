"use client";
import Link from "next/link";
import { createContext, useActionState, useContext, useId, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { btnCls, inputCls, fieldLabelCls } from "@/components/ui";
import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import { LEAD_CHANNEL_REQUIRED, LEAD_CHANNEL_UNKNOWN_HINT, LEAD_CHANNELS } from "@/lib/lead-channel-contract";
import { createManualLeadAction } from "@/lib/platform-manual-lead-actions";
import { LEAD_DIRECTIONS, MANUAL_LEAD_SOURCE_REQUIRED, MANUAL_LEAD_SOURCES, type ManualLeadState } from "@/lib/platform-manual-lead-contract";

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
/**
 * Что сказать про «Откуда узнал» после ответа: выбор пишется отдельным вызовом, и он может не записаться;
 * у повторного контакта канал уже мог быть записан раньше — его правят в карточке, а не новым выбором.
 */
function touchNote(state: ManualLeadState): string {
  if (state.touch === "forbidden") return " «Откуда узнал» не записано: нет права менять этого лида.";
  if (state.touch === "failed") return " «Откуда узнал» не записалось — укажите его в карточке лида.";
  if (state.status === "duplicate") return state.leadId ? " «Откуда узнал» уточняйте в карточке лида." : " «Откуда узнал» для него не записано.";
  return "";
}

/**
 * Браузер шлёт `invalid` каждому пустому полю по порядку; `preventDefault` убирает его собственный фокус,
 * поэтому фокус ставим сами и только на первое неверное поле — иначе его забрало бы последнее.
 */
function focusFirstInvalid(field: HTMLSelectElement) {
  // Только поля: `fieldset` с пустым полем внутри тоже `:invalid` и стоит раньше в порядке документа.
  if (field.form?.querySelector("input:invalid, select:invalid, textarea:invalid") === field) field.focus();
}

/** `prefill` — лид по звонку (телефон сотрудника): номер и источник известны, «Добавить ещё одного» там не нужно (`onAnother` нет). */
export function ManualLeadEditor({ requestId, ownerId, owners, onAnother, onClose, onSaved, prefill }: Readonly<{
  requestId: string; ownerId: string; owners: readonly Readonly<{ id: string; displayName: string }>[];
  onAnother?: () => void; onClose: () => void; onSaved?: (leadId: string | null) => void;
  prefill?: Readonly<{ phone: string; source: keyof typeof MANUAL_LEAD_SOURCES }>;
}>) {
  const frozen = useRef<FormData | null>(null);
  const [currentRequestId, setCurrentRequestId] = useState(requestId);
  // Источник не выбран — браузер не отправляет форму и говорит «Выберите
  // источник» под полем (Э8.11); сервер отвечает тем же словом.
  const [sourceMissing, setSourceMissing] = useState(false);
  const sourceErrorId = useId();
  // «Откуда узнал» — то же правило: без значения по умолчанию, «Не известно» выбирают явно.
  const [channelMissing, setChannelMissing] = useState(false);
  const [channelUnknown, setChannelUnknown] = useState(false);
  const channelErrorId = useId();
  const channelHintId = useId();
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
  const messages: Record<ManualLeadState["status"], string> = {
    idle: "", saved: "Лид сохранён.",
    // Ссылка «Открыть лида» — путь к существующему; без неё остаётся только просьба к Admin.
    duplicate: state.leadId ? "Такой контакт уже есть." : "Такой контакт уже есть, но открыть его вам нельзя. Попросите Admin проверить контакт.",
    invalid: "Проверьте имя, контакт и дату следующего действия.", source_required: `${MANUAL_LEAD_SOURCE_REQUIRED}.`, channel_required: `${LEAD_CHANNEL_REQUIRED}.`, forbidden: "Нет права на это действие. Обновите страницу после проверки доступа.",
    request_conflict: "Это уже отправлялось с другими данными. Сначала проверьте воронку.", unavailable: "Не удалось узнать результат. Ваши данные остались в форме — нажмите «Повторить тот же запрос», дубль не создастся.",
  };
  return <form action={action} className="max-w-3xl space-y-4" aria-busy={pending}>
    <input type="hidden" name="request_id" value={currentRequestId} />
    <fieldset disabled={locked} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className={fieldLabelCls}>Имя</span><input name="name" required maxLength={300} className={inputCls} /></label>
        <label><span className={fieldLabelCls}>Телефон</span><input name="phone" type="tel" defaultValue={prefill?.phone} maxLength={50} className={inputCls} /></label>
        <label><span className={fieldLabelCls}>Email, если телефона нет</span><input name="email" type="email" maxLength={320} className={inputCls} /></label>
        <label><span className={fieldLabelCls}>Источник</span><select name="source" required defaultValue={prefill?.source ?? ""}
          aria-invalid={sourceMissing || undefined} aria-describedby={sourceMissing ? sourceErrorId : undefined}
          onInvalid={(event) => {
            // Одно сообщение — строка под полем, без всплывающей подсказки браузера поверх неё.
            event.preventDefault();
            event.currentTarget.setCustomValidity(MANUAL_LEAD_SOURCE_REQUIRED);
            focusFirstInvalid(event.currentTarget);
            setSourceMissing(true);
          }}
          onChange={(event) => { event.currentTarget.setCustomValidity(""); setSourceMissing(false); }}
          className={`${inputCls} aria-[invalid=true]:border-danger`}>
          <option value="">Не выбрано</option>{Object.entries(MANUAL_LEAD_SOURCES).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </select>{sourceMissing ? <span id={sourceErrorId} role="alert" className="mt-1 block t-body-compact text-danger">{MANUAL_LEAD_SOURCE_REQUIRED}</span> : null}</label>
        <label><span className={fieldLabelCls}>Откуда узнал</span><select name="channel" required defaultValue=""
          aria-invalid={channelMissing || undefined} aria-describedby={channelMissing ? channelErrorId : channelUnknown ? channelHintId : undefined}
          onInvalid={(event) => {
            event.preventDefault();
            event.currentTarget.setCustomValidity(LEAD_CHANNEL_REQUIRED);
            focusFirstInvalid(event.currentTarget);
            setChannelMissing(true);
          }}
          onChange={(event) => { event.currentTarget.setCustomValidity(""); setChannelMissing(false); setChannelUnknown(event.currentTarget.value === "unknown"); }}
          className={`${inputCls} aria-[invalid=true]:border-danger`}>
          <option value="">Не выбрано</option>{Object.entries(LEAD_CHANNELS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </select>{channelMissing ? <span id={channelErrorId} role="alert" className="mt-1 block t-body-compact text-danger">{LEAD_CHANNEL_REQUIRED}</span>
          : channelUnknown ? <span id={channelHintId} className="mt-1 block t-body-compact text-fg-2">{LEAD_CHANNEL_UNKNOWN_HINT}</span> : null}</label>
        <label><span className={fieldLabelCls}>Ответственный</span><select name="owner_id" defaultValue={ownerId} required className={inputCls}>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.displayName}</option>)}</select></label>
        <label><span className={fieldLabelCls}>Направление</span><select name="direction" className={inputCls}><option value="">Пока не выбрано</option>{Object.entries(LEAD_DIRECTIONS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
      </div>
      <details><summary className="t-label min-h-11 cursor-pointer py-3">Следующее действие</summary><div className="grid gap-4 sm:grid-cols-2">
        <label><span className={fieldLabelCls}>Что сделать</span><textarea name="next_action" maxLength={500} rows={2} className={inputCls} /></label>
        <label><span className={fieldLabelCls}>Срок</span><input name="due_date" type="date" className={inputCls} /></label>
      </div></details>
    </fieldset>
    {/* Вне `fieldset`: «Закрыть» нужен и после сохранения, когда поля уже заблокированы. */}
    <div className="flex flex-wrap items-center gap-3">
      <button className={QUEUE_CONFIRM} disabled={locked}>{pending ? "Сохраняем…" : "Сохранить лида"}</button>
      <button type="button" className={QUEUE_SECONDARY} disabled={pending} onClick={onClose}>{state.status === "saved" ? "Закрыть" : "Отмена"}</button>
    </div>
    {state.status !== "idle" ? <p role={state.status === "saved" ? "status" : "alert"} className="t-body-compact text-fg-2">{messages[state.status]}{state.step === "failed" ? " Следующее действие не записано — задайте его в карточке лида." : ""}{touchNote(state)}</p> : null}
    {state.leadId ? <Link className="inline-flex min-h-11 items-center t-label text-fg underline underline-offset-4" href={`/profile?id=${state.leadId}`}>Открыть лида</Link> : null}
    {state.status === "unavailable" ? <button type="submit" className={QUEUE_CONFIRM} disabled={pending}>Повторить тот же запрос</button> : null}
    {state.status === "saved" && onAnother ? <button type="button" className="t-label inline-flex min-h-11 items-center underline underline-offset-4" onClick={onAnother}>Добавить ещё одного</button> : null}
    {state.status === "request_conflict" ? <div className="flex flex-wrap gap-3"><Link href="/pipeline" target="_blank" rel="noopener noreferrer" className="t-label inline-flex min-h-11 items-center underline underline-offset-4">Проверить воронку в новой вкладке</Link>
      {currentRequestId === state.requestId ? <button type="button" className="t-label inline-flex min-h-11 items-center underline underline-offset-4" onClick={() => setCurrentRequestId(crypto.randomUUID())}>Проверил, продолжить с моим вводом</button> : null}</div> : null}
  </form>;
}
