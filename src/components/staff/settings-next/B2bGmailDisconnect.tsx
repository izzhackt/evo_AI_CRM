"use client";

import { useFormStatus } from "react-dom";

import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { disconnectB2bGmailAction } from "@/lib/b2b-gmail-actions";
import { b2bGmailDisconnectText } from "@/lib/v3/b2b-gmail";

function Confirm({ letters }: Readonly<{ letters: number }>) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={QUEUE_CONFIRM} disabled={pending}>
      {pending ? "Отключаем…" : letters ? "Отключить и удалить" : "Отключить"}
    </button>
  );
}

/** «Отключить»: удаление необратимо, поэтому сначала окно, которое называет, сколько писем исчезнет. */
export function B2bGmailDisconnect({ letters }: Readonly<{ letters: number }>) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button type="button" variant="ghost">Отключить</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Отключить Gmail?</DialogTitle>
          <DialogDescription>{b2bGmailDisconnectText(letters)}</DialogDescription>
        </DialogHeader>
        <form action={disconnectB2bGmailAction}>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Отмена</Button></DialogClose>
            <Confirm letters={letters} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
