"use client";

import { useState, type ReactNode } from "react";

import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

/** Короткое «точно?» перед тем, что заметят клиенты: включить рассылки, остановить идущую. */
export function BroadcastConfirm({ trigger, title, description, confirmLabel, onConfirm }: Readonly<{
  trigger: ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}>) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Отмена</Button>
          <button type="button" className={QUEUE_CONFIRM} onClick={() => { setOpen(false); onConfirm(); }}>{confirmLabel}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
