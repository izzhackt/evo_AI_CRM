"use client";

import { useRef, useState, useTransition, type KeyboardEvent } from "react";

import { setStudentCountryChoiceAction } from "@/lib/portal/country-choice-actions";
import type { PortalStrings } from "@/lib/portal/i18n";

/**
 * Выбор страны поступления: шесть стран и «Пока не решил» (контракт docs/portal/country-timeline-contract.md §5).
 * Один выбор на двух экранах: первый выбор на «Главной» (`home/CountryTimeline`, пока страны нет) и «Страна
 * поступления» в «Профиле» (`profile/CountryChoiceSetting`). С 07.12.2026 (владелец) сменить страну можно только в
 * «Профиле»: на «Главной» кнопки «Сменить страну» нет. Запись — `set_student_country_choice_v1` через серверный
 * экшен: новый requestId на каждое действие, тот же при повторе после сбоя.
 */

export type CountryOption = Readonly<{ code: string; label: string }>;

type Strings = PortalStrings<"timeline">;

function CheckIcon({ className }: Readonly<{ className?: string }>) {
  return (
    <svg className={className} width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M5 10.5l3.2 3.2L15 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Запись выбора: пока идёт, `busy` и `savingCode`; сбой — `failed`, повтор той же страны уходит с тем же requestId
 * (RPC вернёт исходную квитанцию); успех — `onSaved()`.
 */
export function useCountryChoiceSave(onSaved: () => void) {
  const [failed, setFailed] = useState(false);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const retry = useRef<{ country: string; requestId: string } | null>(null);

  const save = (code: string) => {
    if (busy) return;
    const requestId = retry.current?.country === code ? retry.current.requestId : crypto.randomUUID();
    retry.current = { country: code, requestId };
    setFailed(false);
    setSavingCode(code);
    startTransition(async () => {
      let ok = false;
      try {
        ok = (await setStudentCountryChoiceAction(code, requestId)).ok;
      } catch {
        ok = false;
      }
      startTransition(() => {
        setSavingCode(null);
        if (ok) {
          retry.current = null;
          onSaved();
        } else {
          setFailed(true);
        }
      });
    });
  };

  return { busy, savingCode, failed, save, clearFailure: () => setFailed(false) };
}

export function CountryPicker({
  id,
  options,
  current,
  savingCode,
  busy,
  lead,
  strings,
  onChoose,
  onCancel,
}: Readonly<{
  id: string;
  options: readonly CountryOption[];
  current: string | null;
  savingCode: string | null;
  busy: boolean;
  lead: string | null;
  strings: Strings;
  onChoose: (code: string) => void;
  onCancel: (() => void) | null;
}>) {
  const labelId = `${id}-label`;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <div id={id} className="pt-journey-picker" role="group" aria-labelledby={labelId} onKeyDown={onKeyDown}>
      <p id={labelId} className={lead ? "pt-journey-picker-lead" : "pt-sr-only"}>
        {lead ? <span className="pt-sr-only">{strings.choiceGroup}. </span> : strings.choiceGroup}
        {lead}
      </p>
      <ul className="pt-journey-options">
        {options.map((option) => {
          const pressed = option.code === current;
          const saving = option.code === savingCode;
          return (
            <li key={option.code}>
              <button
                type="button"
                className="pt-journey-option"
                data-option={option.code}
                aria-pressed={pressed}
                aria-disabled={busy || undefined}
                data-saving={saving || undefined}
                onClick={() => onChoose(option.code)}
              >
                <span className="pt-journey-option-name">{option.label}</span>
                {saving ? (
                  <span className="pt-journey-option-mark">{strings.saving}</span>
                ) : pressed ? (
                  <span className="pt-journey-option-mark">
                    <CheckIcon className="pt-journey-option-icon" />
                    {strings.current}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {onCancel ? (
        <button type="button" className="pt-btn-ghost pt-journey-cancel" onClick={onCancel}>
          {strings.cancelChange}
        </button>
      ) : null}
    </div>
  );
}
