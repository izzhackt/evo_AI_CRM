"use client";

import { ChevronDownIcon } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type DockMore = Readonly<{
  onReply?: () => void; onNote: () => void;
  /** Есть входящее без ответа: можно отметить, что отвечать не нужно. */
  onNoReply?: () => void;
  /** Нет — писать уже нельзя, ставить «Не писать» незачем. */
  onStop?: () => void;
}>;

/** Редкие действия с партнёром — одной кнопкой: рядом со следующим шагом остаётся один сосед, а не пять. */
export function DockMenu({ onReply, onNote, onNoReply, onStop, onDiscard, disabled = false }: DockMore & Readonly<{ onDiscard?: () => void; disabled?: boolean }>) {
  // Поле открывается, когда меню уже закрылось: пока меню открыто, оно держит фокус у себя, и курсор не попал бы в поле.
  const next = useRef<(() => void) | null>(null);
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
        {onReply ? <DropdownMenuItem onSelect={() => { next.current = onReply; }}>Записать ответ</DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={() => { next.current = onNote; }}>Добавить заметку</DropdownMenuItem>
        {onNoReply ? <DropdownMenuItem onSelect={onNoReply}>Ответ не нужен</DropdownMenuItem> : null}
        {onDiscard || onStop ? <DropdownMenuSeparator /> : null}
        {onDiscard ? <DropdownMenuItem onSelect={onDiscard}>Отменить письмо</DropdownMenuItem> : null}
        {onStop ? <DropdownMenuItem onSelect={onStop}>Больше не писать</DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
