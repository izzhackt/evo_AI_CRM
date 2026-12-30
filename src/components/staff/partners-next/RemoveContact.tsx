"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

import { useB2bCommand } from "./useB2bCommand";

/** Ошибочный номер или адрес убирают: чат с него отвязывается и остаётся в Inbox. Второе нажатие подтверждает. */
export function RemoveContact({ partnerId, contactId, value }: Readonly<{ partnerId: string; contactId: string; value: string }>) {
  const { run, busy, message } = useB2bCommand();
  const [asking, setAsking] = useState(false);
  return (
    <>
      {asking ? (
        <>
          <Button variant="outline" disabled={busy} onClick={() => run("contact.remove", { partnerId, contactId }, () => setAsking(false))}>
            Убрать {value}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Оставить</Button>
        </>
      ) : (
        <button type="button" className="t-caption text-fg-3 underline underline-offset-4" onClick={() => setAsking(true)}
          aria-label={`Убрать контакт ${value}`}>
          убрать
        </button>
      )}
      {message ? <span role="alert" className="t-body-compact text-danger">{message}</span> : null}
    </>
  );
}
