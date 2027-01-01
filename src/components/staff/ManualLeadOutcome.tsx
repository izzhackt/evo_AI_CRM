"use client";

import Link from "next/link";

import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { LEAD_CHANNEL_REQUIRED } from "@/lib/lead-channel-contract";
import { MANUAL_LEAD_SOURCE_REQUIRED, type ManualLeadState } from "@/lib/platform-manual-lead-contract";
import { VIEW_ONLY_MESSAGE } from "@/lib/view-as";

const LINK = "t-label inline-flex min-h-11 items-center underline underline-offset-4";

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

/** Итог «Добавить лида» под полями: слова ответа и то, что можно сделать дальше. Стоит внутри формы. */
export function ManualLeadOutcome({ state, pending, conflictUnchecked, onAnother, onContinue }: Readonly<{
  state: ManualLeadState; pending: boolean;
  /** Конфликт ещё не разобран: кнопка «Проверил, продолжить с моим вводом» нужна. */
  conflictUnchecked: boolean;
  onAnother?: () => void; onContinue: () => void;
}>) {
  const messages: Record<ManualLeadState["status"], string> = {
    idle: "", saved: "Лид сохранён.",
    // Ссылка «Открыть лида» — путь к существующему; без неё остаётся только просьба к администратору.
    duplicate: state.leadId ? "Такой контакт уже есть." : "Такой контакт уже есть, но открыть его вам нельзя. Попросите администратора проверить контакт.",
    invalid: "Проверьте имя, контакт и дату следующего действия.", source_required: `${MANUAL_LEAD_SOURCE_REQUIRED}.`, channel_required: `${LEAD_CHANNEL_REQUIRED}.`, forbidden: "Нет права на это действие. Обновите страницу после проверки доступа.",
    view_only: VIEW_ONLY_MESSAGE,
    request_conflict: "Это уже отправлялось с другими данными. Сначала проверьте воронку.", unavailable: "Не удалось узнать результат. Ваши данные остались в форме — нажмите «Повторить тот же запрос», дубль не создастся.",
  };
  const another = state.status === "saved" ? onAnother : undefined;
  return <>
    {state.status !== "idle" ? <p role={state.status === "saved" ? "status" : "alert"} className="t-body-compact text-fg-2">{messages[state.status]}{state.step === "failed" ? " Следующее действие не записано — задайте его в карточке лида." : ""}{touchNote(state)}</p> : null}
    {state.leadId || another ? <div className="flex flex-wrap items-center gap-x-5">
      {state.leadId ? <Link className={`${LINK} text-fg`} href={`/profile?id=${state.leadId}`}>Открыть лида</Link> : null}
      {another ? <button type="button" className={LINK} onClick={another}>Добавить ещё одного</button> : null}
    </div> : null}
    {state.status === "unavailable" ? <button type="submit" className={QUEUE_CONFIRM} disabled={pending}>Повторить тот же запрос</button> : null}
    {state.status === "request_conflict" ? <div className="flex flex-wrap gap-3"><Link href="/pipeline" target="_blank" rel="noopener noreferrer" className={LINK}>Проверить воронку в новой вкладке</Link>
      {conflictUnchecked ? <button type="button" className={LINK} onClick={onContinue}>Проверил, продолжить с моим вводом</button> : null}</div> : null}
  </>;
}
