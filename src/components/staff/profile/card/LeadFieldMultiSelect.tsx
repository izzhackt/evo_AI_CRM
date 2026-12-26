import { ChevronDownIcon } from "lucide-react";

import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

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
        className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-ctl border border-input bg-surface px-3 py-1.5 text-left text-sm text-fg hover:bg-surface-2 disabled:border-border disabled:bg-surface-2 disabled:text-fg-3">
        <span className="min-w-0 break-words">{value || "—"}</span>
        <ChevronDownIcon className="size-4 shrink-0 text-fg-3" aria-hidden="true" />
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
