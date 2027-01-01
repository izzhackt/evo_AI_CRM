"use client";

import { XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useB2bCommand } from "./useB2bCommand";

/** Ошибочный номер или адрес убирают: чат с него отвязывается и остаётся в Inbox. Второе нажатие подтверждает. */
export function RemoveContact({ partnerId, contactId, value }: Readonly<{ partnerId: string; contactId: string; value: string }>) {
  const { run, busy, message } = useB2bCommand();
  const [open, setOpen] = useState(false);
  const removed = useRef(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="-mr-3 text-fg-3" aria-label={`Убрать контакт ${value}`}><XIcon aria-hidden="true" /></Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid gap-3" aria-label="Убрать контакт"
        // Строка исчезает вместе с кнопкой: фокус — на заголовок «Контакты», а не в начало страницы.
        onCloseAutoFocus={(event) => { if (removed.current) { event.preventDefault(); document.getElementById("b2b-contacts")?.focus(); } }}>
        <p className="t-body-compact break-words text-fg">Убрать {value}? Чат с ним останется в Inbox.</p>
        <button type="button" className={QUEUE_CONFIRM} disabled={busy}
          onClick={() => run("contact.remove", { partnerId, contactId }, () => { removed.current = true; setOpen(false); })}>{busy ? "Убираем…" : "Убрать"}</button>
        {message ? <p role="alert" className="t-body-compact text-danger">{message}</p> : null}
      </PopoverContent>
    </Popover>
  );
}
