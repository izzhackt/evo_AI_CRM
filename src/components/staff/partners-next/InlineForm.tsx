"use client";

import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { B2bOperation } from "@/lib/v3/b2b";

import { useB2bCommand } from "./useB2bCommand";

/** Поля прямо под перепиской: заголовок, одна команда, «Закрыть». После успеха закрывается; при ошибке текст остаётся. */
export function InlineForm({ title, submit, operation, payload, onClose, children }: Readonly<{
  title: string; submit: string; operation: B2bOperation; payload: (form: FormData) => Record<string, unknown>;
  onClose: () => void; children: React.ReactNode;
}>) {
  const { run, busy, message } = useB2bCommand();
  return (
    <form aria-labelledby="b2b-compose" className="grid gap-3 px-5 py-4"
      onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
      onSubmit={(event) => {
        event.preventDefault();
        run(operation, payload(new FormData(event.currentTarget)), onClose);
      }}>
      <div className="flex items-center justify-between gap-2">
        <h3 id="b2b-compose" className="t-section text-fg">{title}</h3>
        <Button type="button" variant="ghost" size="icon" aria-label="Закрыть" onClick={onClose}><XIcon aria-hidden="true" /></Button>
      </div>
      {children}
      {message ? <p role="alert" className="t-body-compact text-danger">{message}</p> : null}
      <div><Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : submit}</Button></div>
    </form>
  );
}
