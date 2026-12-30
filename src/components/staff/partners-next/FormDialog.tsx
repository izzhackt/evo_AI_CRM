"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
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
  children,
}: Readonly<{
  trigger: React.ReactNode;
  title: string;
  submit: string;
  operation: B2bOperation;
  payload: (form: FormData) => Record<string, unknown>;
  onDone?: (result: B2bCommandResult) => void;
  children: React.ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const { run, busy, message, setMessage } = useB2bCommand();

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setMessage(null); }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            run(operation, payload(new FormData(event.currentTarget)), (result) => {
              setOpen(false);
              onDone?.(result);
            });
          }}
        >
          {children}
          {message ? <p role="alert" className="t-body-compact text-danger">{message}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : submit}</Button>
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
