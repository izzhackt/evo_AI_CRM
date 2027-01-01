"use client";

import { XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { CLOSE_CONFIRM } from "@/components/staff/admin-next/SheetGuard";
import { useDirtyGuard } from "@/components/staff/ai-agents/useDirtyGuard";
import { Button } from "@/components/ui/button";
import type { B2bOperation } from "@/lib/v3/b2b";

import { useB2bCommand } from "./useB2bCommand";

/** Поля прямо под перепиской: заголовок, одна команда, «Закрыть». После успеха закрывается; при ошибке текст остаётся. */
export function InlineForm({ title, submit, operation, payload, onClose, blocked = null, children }: Readonly<{
  title: string; submit: string; operation: B2bOperation; payload: (form: FormData) => Record<string, unknown>;
  onClose: () => void;
  /** Почему сохранять уже нельзя (письмо изменилось, пока поле было открыто). */
  blocked?: string | null; children: React.ReactNode;
}>) {
  const { run, busy, message } = useB2bCommand();
  const form = useRef<HTMLFormElement>(null);
  // Набранное не теряется молча: «Закрыть», Esc и переход на другую страницу спрашивают.
  const [dirty, setDirty] = useState(false);
  useDirtyGuard(dirty);
  const close = () => { if (!dirty || window.confirm(CLOSE_CONFIRM)) onClose(); };
  return (
    <form ref={form} aria-labelledby="b2b-compose" className="mx-auto grid w-full max-w-[44rem] gap-3 px-5 py-4" data-unsaved={dirty ? "" : undefined}
      onChange={() => setDirty(true)}
      onKeyDown={(event) => { if (event.key === "Escape") close(); }}
      onSubmit={(event) => {
        event.preventDefault();
        run(operation, payload(new FormData(event.currentTarget)), () => {
          // Поле уже закрыли, не дождавшись ответа: запоздалый успех не закрывает то, что открыли после него.
          if (form.current) onClose();
        });
      }}>
      <div className="flex items-center justify-between gap-2">
        <h3 id="b2b-compose" className="t-section text-fg">{title}</h3>
        <Button type="button" variant="ghost" size="icon" aria-label="Закрыть" onClick={close}><XIcon aria-hidden="true" /></Button>
      </div>
      {children}
      {blocked || message ? <p role="alert" className="t-body-compact text-danger">{blocked ?? message}</p> : null}
      <div><Button type="submit" disabled={busy || blocked !== null}>{busy ? "Сохраняем…" : submit}</Button></div>
    </form>
  );
}
