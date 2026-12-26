import { ChevronDownIcon } from "lucide-react";

import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { chosenValues, toggleChosen } from "./lead-fields";

/** Несколько значений из списка, как в amoCRM: меню с галочками. Значение не из списка остаётся отмеченным. */
export function LeadFieldMultiSelect({ id, label, value, options, disabled, onChange }: Readonly<{
  id: string;
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  disabled: boolean;
  onChange: (value: string) => void;
}>) {
  const chosen = chosenValues(value);
  const listed = options.map(([code]) => code);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger id={id} type="button" disabled={disabled} aria-label={`${label}: ${value || "не выбрано"}`}
        className="group/multi flex min-h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-ctl border border-transparent bg-transparent px-1.5 py-1 text-left text-sm text-fg hover:border-border-strong hover:bg-surface-2 disabled:border-transparent disabled:bg-transparent disabled:text-fg-3 data-[state=open]:border-border-strong data-[state=open]:bg-surface pointer-coarse:min-h-11">
        <span className={cn("min-w-0 break-words", !value && "text-fg-3")}>{value || "—"}</span>
        {/* Как у выбора рядом: мышью стрелка видна при наведении, фокусе и открытом меню, на сенсорном экране — всегда. */}
        <ChevronDownIcon className="size-3.5 shrink-0 text-fg-3 pointer-fine:invisible group-hover/multi:visible group-focus-visible/multi:visible group-data-[state=open]/multi:visible" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {[...listed, ...chosen.filter((item) => !listed.includes(item))].map((item) => (
          <DropdownMenuCheckboxItem key={item} checked={chosen.includes(item)} onSelect={(event) => event.preventDefault()}
            onCheckedChange={(on) => onChange(toggleChosen(value, item, on === true))}>
            {item}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
