"use client";

import { useId, useState, type ComponentProps } from "react";

import type { DateWarningKind } from "@/lib/date-warnings";

import { DateWarning } from "./DateWarning";

/** Поле даты в форме без своего состояния: предупреждение идёт за набранным и после сброса формы — за тем, что в поле осталось. */
export function WarnedDateInput({ kind, type = "date", ...props }: Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "ref">
  & { kind: DateWarningKind; type?: "date" | "datetime-local" }) {
  const id = useId();
  const [value, setValue] = useState(String(props.defaultValue ?? ""));
  return (
    <>
      <input {...props} type={type} aria-describedby={props["aria-describedby"] ? `${props["aria-describedby"]} ${id}` : id}
        onChange={(event) => setValue(event.target.value)}
        ref={(input) => {
          const form = input?.form;
          // Читаем поле после сброса: `keepFormValues` может его отменить, и набранное останется.
          const sync = () => { setTimeout(() => setValue(input?.value ?? "")); };
          form?.addEventListener("reset", sync);
          return () => form?.removeEventListener("reset", sync);
        }} />
      <DateWarning id={id} value={value.slice(0, 10)} kind={kind} />
    </>
  );
}
