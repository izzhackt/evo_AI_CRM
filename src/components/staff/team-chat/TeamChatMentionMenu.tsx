"use client";

import type { RefObject } from "react";

import { PopoverContent } from "@/components/ui/popover";
import type { TeamChatParticipant } from "@/lib/platform-team-chat";

export const mentionOptionId = (listId: string, index: number) => `${listId}-option-${index}`;

/**
 * Список «@» над полем командного чата (тот же приём, что у списка «/»): фокус остаётся в поле, строку выбирает
 * клавиатура поля через `aria-activedescendant`; мышь выбирает щелчком и фокус не уводит.
 */
export function TeamChatMentionMenu({ listId, items, activeIndex, field, onPick, onHover }: Readonly<{
  listId: string; items: readonly TeamChatParticipant[]; activeIndex: number;
  field: RefObject<HTMLTextAreaElement | null>;
  onPick: (person: TeamChatParticipant) => void; onHover: (index: number) => void;
}>) {
  const active = items[activeIndex];
  return (
    <PopoverContent side="top" align="start" aria-label="Кого упомянуть" className="w-64 gap-0 p-1"
      onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onInteractOutside={(event) => { if (event.target === field.current) event.preventDefault(); }}>
      <p role="status" className="sr-only">{active ? `${active.displayName}, ${activeIndex + 1} из ${items.length}` : ""}</p>
      <ul id={listId} role="listbox" aria-label="Коллеги">
        {items.map((person, index) => (
          <li key={person.membershipId} id={mentionOptionId(listId, index)} role="option" aria-selected={index === activeIndex}
            title={person.displayName} onClick={() => onPick(person)} onMouseMove={() => { if (index !== activeIndex) onHover(index); }}
            className={`cursor-pointer truncate rounded-ctl px-2.5 py-1.5 t-body text-fg ${index === activeIndex ? "bg-accent-weak font-semibold" : ""}`}>
            {person.displayName}
          </li>
        ))}
      </ul>
    </PopoverContent>
  );
}
