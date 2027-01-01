"use client";

import { useRef, useState, type FormEvent, type RefObject } from "react";

import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "../queue/queue-buttons";

/**
 * Переспросить перед сохранением (проверка 30.12.2026, №14 и №52): `question` по отправляемым полям даёт вопрос словами
 * или null. Пока вопрос не подтверждён «Да, сохранить», форма не уходит; правка полей (`onChange={confirm.cancel}`) его снимает.
 */
export function useSaveConfirm(question: (form: FormData) => string | null) {
  const [asked, setAsked] = useState<string | null>(null);
  const yes = useRef<HTMLButtonElement>(null);
  return {
    asked,
    yes,
    cancel: () => setAsked(null),
    /** true — отправлять; false — сначала спросить (отправка отменена). */
    guard(event: FormEvent<HTMLFormElement>): boolean {
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const next = submitter !== null && submitter === yes.current ? null : question(new FormData(event.currentTarget));
      setAsked(next);
      if (next === null) return true;
      event.preventDefault();
      return false;
    },
  };
}

/**
 * Вопрос с ответом на месте. Стоит после «Сохранить» формы: тогда Enter в поле не подтверждает за человека.
 * `form` — id формы, когда вопрос стоит вне неё (поля ссылаются на форму атрибутом).
 */
export function SaveConfirm({ asked, yesRef, onCancel, disabled, form }: Readonly<{
  asked: string | null;
  yesRef: RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
  disabled?: boolean;
  form?: string;
}>) {
  if (asked === null) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-ctl border border-border bg-surface-2 px-3 py-2.5" data-testid="v3-save-confirm">
      <p className="w-full t-body-compact text-fg">{asked}</p>
      <button ref={yesRef} type="submit" form={form} disabled={disabled} className={QUEUE_CONFIRM}>Да, сохранить</button>
      {/* Не «Отмена»: рядом у формы есть своя «Отмена», которая закрывает её вместе с вводом. */}
      <button type="button" className={QUEUE_SECONDARY} onClick={onCancel}>Исправить</button>
    </div>
  );
}
