"use client";

import { NativeSelect } from "@/components/ui/native-select";
import { B2B_STAGE_LABELS, B2B_STAGES, type B2bPartner, type B2bStage } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

import { useB2bCommand } from "./useB2bCommand";

const PATH: readonly B2bStage[] = B2B_STAGES.filter((stage) => stage !== "declined");

/** Дорожка до партнёрства и сам этап: меняется здесь же, без окна. «Не интересно» — вне дорожки. */
export function StageControl({ partner, readOnly }: Readonly<{ partner: B2bPartner; readOnly: boolean }>) {
  const { run, busy, message } = useB2bCommand();
  const reached = PATH.indexOf(partner.stage);
  return (
    <div className="grid gap-2">
      {reached < 0 ? null : <div aria-hidden="true" className="flex gap-1">
        {PATH.map((stage, index) => (
          <span key={stage} className={cn("h-1.5 flex-1 rounded-full", index <= reached ? "bg-fg" : "bg-surface-2")} />
        ))}
      </div>}
      {readOnly ? <p className="t-item text-fg">{B2B_STAGE_LABELS[partner.stage]}</p> : (
        <NativeSelect aria-label="Этап" value={partner.stage} disabled={busy}
          onChange={(event) => run("partner.save", { partnerId: partner.id, stage: event.target.value as B2bStage })}>
          {B2B_STAGES.map((stage) => <option key={stage} value={stage}>{B2B_STAGE_LABELS[stage]}</option>)}
        </NativeSelect>
      )}
      {message ? <p role="alert" className="t-meta text-danger">{message}</p> : null}
    </div>
  );
}
