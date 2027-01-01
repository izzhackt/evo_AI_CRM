"use client";

import { useTransition, type ReactNode } from "react";

import { Icon } from "@/components/icons";
import { mayLeave } from "@/components/staff/ai-agents/useDirtyGuard";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** «Смотреть как» (владелец 28.12): что получает оболочка. Без значения имя внизу меню — просто подпись. */
export type ViewAsProps = Readonly<{
  people: readonly Readonly<{ id: string; name: string }>[];
  /** Чьими глазами смотрят сейчас; null — обычный вход. */
  viewing: string | null;
  pickAction: (membershipId: string) => void | Promise<void>;
  exitAction: () => void | Promise<void>;
}>;

/** Имя внизу меню и есть переключатель: щёлкнул — список сотрудников. Во время просмотра имя на тёмном фоне. */
export function ViewAsMenu({ people, viewing, pickAction, exitAction, rail, children }: ViewAsProps & Readonly<{ rail: boolean; children: ReactNode }>) {
  const [pending, startTransition] = useTransition();
  // Смена вида уводит со страницы без ссылки: сначала спросить о несохранённых полях.
  function switchView(action: () => void | Promise<void>) {
    if (mayLeave()) startTransition(() => action());
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={pending}>
        <button
          type="button"
          data-testid="view-as-open"
          className={cn(
            "mx-2 mb-2 mt-1 flex min-h-11 min-w-0 items-center gap-2 rounded-nav px-3 py-1.5 text-start transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            viewing === null ? "text-fg hover:bg-surface-2" : "bg-fg text-surface",
            rail && "md:justify-center md:px-0",
          )}
        >
          <span className={cn("min-w-0 flex-1", rail && "md:sr-only")}>{children}</span>
          <Icon name="eye" size={18} className="shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="min-w-56 max-w-80">
        {viewing === null ? <DropdownMenuLabel>Смотреть как</DropdownMenuLabel> : (
          <>
            <DropdownMenuItem onSelect={() => switchView(exitAction)}>Вернуться к себе</DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {people.map((person) => (
          <DropdownMenuItem key={person.id} title={person.name} onSelect={() => switchView(() => pickAction(person.id))}>
            <span className="min-w-0 truncate">{shortPersonName(person.name)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
