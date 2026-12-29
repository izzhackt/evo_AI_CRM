"use client";

import { SearchIcon } from "lucide-react";

import { Input } from "@/components/ui/input";

/** Поиск сразу по всем стопкам вкладки: задача, клиент, студент, сотрудник. */
export function TaskSearch({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <div className="relative w-full min-w-0 @[58rem]:w-[17.5rem] @[58rem]:shrink">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
      <Input type="search" data-queue-search="" maxLength={200} aria-label="Поиск по задачам: клиент, задача, сотрудник" placeholder="Клиент, задача, сотрудник"
        value={value} onChange={(event) => onChange(event.target.value)} className="pl-9" />
    </div>
  );
}
