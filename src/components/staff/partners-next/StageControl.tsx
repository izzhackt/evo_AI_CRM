"use client";

import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { B2B_STAGE_LABELS, B2B_STAGES, type B2bPartner } from "@/lib/v3/b2b";

import { useB2bCommand } from "./useB2bCommand";

/** Этап партнёра; меняется здесь же, выбором из меню. */
export function StageControl({ partner, readOnly }: Readonly<{ partner: B2bPartner; readOnly: boolean }>) {
  const { run, busy, message } = useB2bCommand();
  const label = B2B_STAGE_LABELS[partner.stage];
  if (readOnly) return <p className="t-body-compact px-2 text-fg">{label}</p>;
  return (
    <>
      {message ? <p role="alert" className="t-meta text-danger">{message}</p> : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" aria-label={`Этап: ${label}. Изменить`} aria-busy={busy}>
            {busy ? "Сохраняем…" : label}<ChevronDownIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuRadioGroup value={partner.stage}
            onValueChange={(stage) => { if (!busy && stage !== partner.stage) run("partner.save", { partnerId: partner.id, stage }); }}>
            {B2B_STAGES.map((stage) => <DropdownMenuRadioItem key={stage} value={stage}>{B2B_STAGE_LABELS[stage]}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
