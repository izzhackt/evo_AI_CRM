"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { CountryChoiceSource } from "@/lib/portal/country-choice";
import type { PortalStrings } from "@/lib/portal/i18n";

import { CountryPicker, useCountryChoiceSave, type CountryOption } from "../CountryPicker";

/**
 * «Страна поступления» в «Профиле» (решение владельца 07.12.2026): единственное место, где студент меняет страну; на
 * «Главной» кнопки «Сменить страну» нет. Страна и тихая кнопка; по нажатию раскрывается тот же выбор, что был на
 * «Главной» (`CountryPicker`, тот же экшен и тот же requestId при повторе). Выбора ещё нет, или его не удалось
 * прочитать, — выбор открыт сразу. После сохранения выбор закрывается, фокус возвращается на кнопку (читалка
 * называет новую страну), а страна в строке обновляется вместе со страницей.
 */
export function CountryChoiceSetting({
  choice,
  source,
  readFailed,
  options,
  strings,
}: Readonly<{
  /** Сохранённая страна: код из study-countries.json или UNDECIDED; `null` — выбора нет. */
  choice: string | null;
  /** Откуда выбор; `null`, если чтение выбора не удалось. */
  source: CountryChoiceSource | null;
  readFailed: boolean;
  /** Шесть стран и «Пока не решил» (код UNDECIDED), названия из study-countries.json. */
  options: readonly CountryOption[];
  strings: PortalStrings<"timeline">;
}>) {
  const baseId = useId();
  const pickerId = `${baseId}-picker`;
  const nowId = `${baseId}-now`;
  const changeRef = useRef<HTMLButtonElement>(null);
  const pickerWrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const { busy, savingCode, failed, save, clearFailure } = useCountryChoiceSave(() => {
    setOpen(false);
    setSavedCount((count) => count + 1);
  });

  const label = choice === null ? null : options.find((option) => option.code === choice)?.label ?? null;
  const hasChoice = label !== null;
  const showPicker = !hasChoice || open;

  // Открытый выбор начинается с текущей страны, чтобы клавиатура попадала в него сразу.
  useEffect(() => {
    if (!open) return;
    const root = pickerWrapRef.current;
    const target = root?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?? root?.querySelector<HTMLButtonElement>(".pt-journey-option");
    target?.focus();
  }, [open]);

  // После сохранения фокус на кнопке: у студента, выбравшего страну впервые, она появляется вместе с обновлённой страницей.
  useEffect(() => {
    if (savedCount > 0) changeRef.current?.focus();
  }, [savedCount, hasChoice]);

  const close = () => {
    setOpen(false);
    clearFailure();
    changeRef.current?.focus();
  };

  const choose = (code: string) => {
    if (busy) return;
    // Та же страна, уже сохранённая студентом: писать нечего, выбор просто закрывается.
    if (code === choice && source === "saved") {
      close();
      return;
    }
    save(code);
  };

  // Откуда страна: подпись только в открытом выборе, на самой строке её нет.
  const sourceNote = source === "application"
    ? strings.sourceApplication
    : source === "case"
      ? strings.sourceCase
      : null;

  return (
    <div className="pt-profile-country" aria-busy={busy || undefined}>
      <p role="status" className="pt-sr-only">{busy ? strings.saving : ""}</p>
      {readFailed ? <p role="alert" className="pt-journey-alert">{strings.readError}</p> : null}
      {hasChoice ? (
        <div className="pt-profile-country-row">
          <p id={nowId} className="pt-profile-country-now">{label}</p>
          <button
            ref={changeRef}
            type="button"
            className="pt-btn-ghost"
            aria-expanded={open}
            aria-controls={open ? pickerId : undefined}
            aria-describedby={nowId}
            onClick={() => (open ? close() : setOpen(true))}
          >
            {strings.changeCountry}
          </button>
        </div>
      ) : null}
      {showPicker ? (
        <div ref={pickerWrapRef} className="pt-journey-picker-wrap" data-mode={hasChoice ? "change" : "choose"}>
          <CountryPicker
            id={pickerId}
            options={options}
            current={choice}
            savingCode={savingCode}
            busy={busy}
            lead={hasChoice ? (sourceNote ? `${sourceNote} ${strings.changeLead}` : strings.changeLead) : null}
            strings={strings}
            onChoose={choose}
            onCancel={hasChoice ? close : null}
          />
          {failed ? <p role="alert" className="pt-journey-alert">{strings.saveError}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
