"use client";

import { useId, useState, type ComponentProps } from "react";

import type { DateWarningKind } from "@/lib/date-warnings";

import { DateWarning } from "./DateWarning";

/** Поле даты в форме без своего состояния: предупреждение идёт за набранным и пропадает, когда форму сбрасывают. */
export function WarnedDateInput({ kind, ...props }: Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "ref"> & { kind: DateWarningKind }) {
  const id = useId();
  const [value, setValue] = useState(String(props.defaultValue ?? ""));
  return (
    <>
      <input {...props} type="date" aria-describedby={id} onChange={(event) => setValue(event.target.value)}
        ref={(input) => {
          const form = input?.form;
          const clear = () => setValue(String(props.defaultValue ?? ""));
          form?.addEventListener("reset", clear);
          return () => form?.removeEventListener("reset", clear);
        }} />
      <DateWarning id={id} value={value} kind={kind} />
    </>
  );
}
