"use client";

import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { B2B_STAGE_LABELS, B2B_STAGES, type B2bPartner, type B2bStage } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

import { useB2bCommand } from "./useB2bCommand";

const PATH: readonly B2bStage[] = B2B_STAGES.filter((stage) => stage !== "declined");

/** Дорожка до партнёрства и сам этап: меняется здесь же, выбором из меню. «Не интересно» — вне дорожки. */
export function StageControl({ partner, readOnly }: Readonly<{ partner: B2bPartner; readOnly: boolean }>) {
  const { run, busy, message } = useB2bCommand();
  const reached = PATH.indexOf(partner.stage);
  const label = B2B_STAGE_LABELS[partner.stage];
  return (
    <div className="grid gap-2">
      {reached < 0 ? null : (
        <div aria-hidden="true" className="flex gap-1">
          {PATH.map((stage, index) => (
            <span key={stage} className={cn("h-1.5 flex-1 rounded-full", index <= reached ? "bg-fg" : "bg-surface-2")} />
          ))}
        </div>
      )}
      {readOnly ? <p className="t-item text-fg">{label}</p> : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="w-full justify-between" aria-label={`Этап: ${label}. Изменить`} aria-busy={busy}>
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
      )}
      {message ? <p role="alert" className="t-meta text-danger">{message}</p> : null}
    </div>
  );
}
