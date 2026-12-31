"use client";

import { ChevronDownIcon } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type DockMore = Readonly<{
  onReply?: () => void; onNote: () => void;
  /** Нет — писать уже нельзя, ставить «Не писать» незачем. */
  onStop?: () => void;
}>;

/** Редкие действия с партнёром — одной кнопкой: рядом со следующим шагом остаётся один сосед, а не пять. */
export function DockMenu({ onReply, onNote, onStop, onDiscard, disabled = false }: DockMore & Readonly<{ onDiscard?: () => void; disabled?: boolean }>) {
  // Поле открывается, когда меню уже закрылось: пока меню открыто, оно держит фокус у себя, и курсор не попал бы в поле.
  const next = useRef<(() => void) | null>(null);
  const field = (open: () => void) => () => { next.current = open; };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" disabled={disabled}>Ещё<ChevronDownIcon aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56"
        onCloseAutoFocus={(event) => {
          const open = next.current;
          if (!open) return;
          event.preventDefault();
          next.current = null;
          open();
        }}>
        {onReply ? <DropdownMenuItem onSelect={field(onReply)}>Записать ответ</DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={field(onNote)}>Добавить заметку</DropdownMenuItem>
        {onDiscard || onStop ? <DropdownMenuSeparator /> : null}
        {onDiscard ? <DropdownMenuItem onSelect={onDiscard}>Отменить письмо</DropdownMenuItem> : null}
        {onStop ? <DropdownMenuItem onSelect={onStop}>Больше не писать</DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
