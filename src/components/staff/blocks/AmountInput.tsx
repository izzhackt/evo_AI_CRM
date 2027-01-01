"use client";

import { useEffect, useId, useRef, type ComponentProps } from "react";

import { MONEY_INPUT_PATTERN, moneyInputProblem, moneyInputWords } from "@/lib/money-input";

/**
 * Поле суммы (проверка 30.12.2026, №53): под ним сказано, как набирать, а браузер отказывает теми же словами —
 * отдельно формат, ноль и слишком большая сумма. Возвращает поле и подсказку двумя узлами — ставить внутрь блока
 * (метки), а не прямо в сетку. `hint={false}` — в тесной строке; у поля только для чтения подсказки нет.
 */
export function AmountInput({ positive = false, hint = true, onInput, ...props }: ComponentProps<"input"> & Readonly<{
  /** Ноль не принимается (платёж). */
  positive?: boolean;
  hint?: boolean;
}>) {
  const ref = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const check = (input: HTMLInputElement | null) => {
    const problem = input ? moneyInputProblem(input.value, { positive }) : null;
    input?.setCustomValidity(problem ? moneyInputWords[problem] : "");
  };
  // Значение меняется и без набора (сервер, подстановка остатка) — проверяется после каждого рендера.
  useEffect(() => check(ref.current));
  const shown = hint && !props.readOnly;
  const described = [props["aria-describedby"], shown ? hintId : null].filter(Boolean).join(" ") || undefined;
  return (
    <>
      <input inputMode="decimal" pattern={MONEY_INPUT_PATTERN} {...props} ref={ref} aria-describedby={described}
        onInput={(event) => { check(event.currentTarget); onInput?.(event); }} />
      {/* Скрыта от имени поля (метка обёртывает поле) и читается как его описание. */}
      {shown ? <span id={hintId} aria-hidden="true" className="block t-meta font-normal text-fg-2">{moneyInputWords.hint}</span> : null}
    </>
  );
}
