"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useB2bCommand } from "./useB2bCommand";

/** Ошибочный номер или адрес убирают: чат с него отвязывается и остаётся в Inbox. Второе нажатие подтверждает. */
export function RemoveContact({ partnerId, contactId, value }: Readonly<{ partnerId: string; contactId: string; value: string }>) {
  const { run, busy, message } = useB2bCommand();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="-my-3 -mr-3 text-fg-3" aria-label={`Убрать контакт ${value}`}><XIcon aria-hidden="true" /></Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid gap-3" aria-label="Убрать контакт">
        <p className="t-body-compact break-words text-fg">Убрать {value}? Чат с ним останется в Inbox.</p>
        <Button variant="destructive" disabled={busy} onClick={() => run("contact.remove", { partnerId, contactId }, () => setOpen(false))}>Убрать</Button>
        {message ? <p role="alert" className="t-body-compact text-danger">{message}</p> : null}
      </PopoverContent>
    </Popover>
  );
}
