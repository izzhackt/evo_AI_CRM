"use client";

import { useRef, useState } from "react";

import { CLOSE_CONFIRM } from "@/components/staff/admin-next/SheetGuard";
import { useDirtyGuard } from "@/components/staff/ai-agents/useDirtyGuard";
import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { B2bCommandResult, B2bOperation } from "@/lib/v3/b2b";

import { useB2bCommand } from "./useB2bCommand";

/** Подпись и поле одним блоком. */
export function Field({ id, label, children }: Readonly<{ id: string; label: string; children: React.ReactNode }>) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** Окно с одной командой: поля → `payload(form)` → команда; после успеха окно закрывается. */
export function FormDialog({
  trigger,
  title,
  submit,
  operation,
  payload,
  onDone,
  onClosed,
  children,
}: Readonly<{
  trigger: React.ReactNode;
  title: string;
  submit: string;
  operation: B2bOperation;
  payload: (form: FormData) => Record<string, unknown>;
  onDone?: (result: B2bCommandResult) => void;
  /** Окно закрылось после сохранения: фокус забирает хозяин, а не кнопка-открывалка (она могла исчезнуть). */
  onClosed?: () => void;
  children: React.ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const { run, busy, message, setMessage } = useB2bCommand();
  const saved = useRef(false);
  // Набранное не пропадает молча: Esc, щелчок мимо и крестик спрашивают, как и закрытие вкладки.
  const [dirty, setDirty] = useState(false);
  useDirtyGuard(open && dirty);

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!next && dirty && !window.confirm(CLOSE_CONFIRM)) return;
      saved.current = false; setDirty(false); setOpen(next); if (!next) setMessage(null);
    }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent aria-describedby={undefined}
        onCloseAutoFocus={(event) => { if (saved.current && onClosed) { event.preventDefault(); onClosed(); } }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onChange={() => setDirty(true)}
          onSubmit={(event) => {
            event.preventDefault();
            run(operation, payload(new FormData(event.currentTarget)), (result) => {
              saved.current = true;
              setDirty(false);
              setOpen(false);
              onDone?.(result);
            });
          }}
        >
          {children}
          {message ? <p role="alert" className="t-body-compact text-danger">{message}</p> : null}
          <DialogFooter>
            <button type="submit" className={QUEUE_CONFIRM} disabled={busy}>{busy ? "Сохраняем…" : submit}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Непустые поля формы — без пустых строк в запросе. */
export function filled(form: FormData, names: readonly string[]): Record<string, string> {
  return Object.fromEntries(names.flatMap((name) => {
    const value = String(form.get(name) ?? "").trim();
    return value ? [[name, value]] : [];
  }));
}
