"use client";

import { useTransition, type ReactNode } from "react";

import { shortPersonName } from "@/components/staff/queue/person-name";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** «Смотреть как» (владелец 28.12): что получает оболочка. Без значения ни кнопки, ни полосы нет. */
export type ViewAsProps = Readonly<{
  people: readonly Readonly<{ id: string; name: string }>[];
  /** Чьими глазами смотрят сейчас; null — обычный вход. */
  viewing: string | null;
  pickAction: (membershipId: string) => void | Promise<void>;
  exitAction: () => void | Promise<void>;
}>;

/** Маленький список у кнопки: щёлкнул имя — смотришь глазами этого сотрудника. */
export function ViewAsMenu({ people, pickAction, trigger }: Readonly<Pick<ViewAsProps, "people" | "pickAction"> & { trigger: ReactNode }>) {
  const [pending, startTransition] = useTransition();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={pending}>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="min-w-56">
        {people.map((person) => (
          <DropdownMenuItem key={person.id} title={person.name} onSelect={() => startTransition(() => pickAction(person.id))}>
            {shortPersonName(person.name)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
