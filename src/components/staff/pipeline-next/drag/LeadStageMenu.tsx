import { useState } from "react";

import { Icon } from "@/components/icons";
import { TopLayerMenu } from "@/components/staff/board/TopLayerMenu";
import { useLeadDrag } from "@/components/staff/pipeline-next/drag/lead-drag-context";
import { leadLabel } from "@/components/staff/pipeline-next/pipeline-next-model";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";

const ITEM = "flex min-h-11 w-full items-center rounded-nav px-2 text-left t-label text-fg hover:bg-surface-2";

/**
 * «⋯ → Переместить в…»: то же перемещение без перетаскивания — для клавиатуры, читалки и касания, как на доске поступления. Пункты
 * появляются, когда до кнопки дошли: у сотен карточек они лежали бы в странице зря. Нажатие в меню карточку не поднимает.
 */
export function LeadStageMenu({ lead }: Readonly<{ lead: PipelineLead }>) {
  const drag = useLeadDrag();
  const [reached, setReached] = useState(false);
  const reach = () => setReached(true);
  if (!drag?.enabled || lead.stageKey === "handed_off") return null;
  // На доске только отмеченные в «Фильтрах» этапы: другого рабочего этапа может не быть, и пустое меню не показываем.
  const targets = drag.stages.filter((stage) => !stage.terminal && stage.key !== lead.stageKey);
  if (targets.length === 0) return null;
  return (
    <div className="v3-card-menu relative z-10 -my-1.5 -me-2 shrink-0" onMouseDown={(event) => event.stopPropagation()}>
      <TopLayerMenu
        label={`Переместить лида: ${leadLabel(lead)}`}
        menuLabel="Переместить в…"
        trigger={<Icon name="more-horizontal" size={20} />}
        triggerProps={{ onPointerEnter: reach, onFocus: reach, onClick: reach, disabled: drag.busy(lead.id) }}
        triggerClassName="flex size-8 items-center justify-center rounded-nav text-fg-2 hover:bg-surface-2 hover:text-fg"
        menuClassName="w-64 rounded-ctl border border-border bg-surface p-1 shadow-evo-lg"
        testId="v3-pipeline-move"
      >
        {(close) => (reached ? (
          <>
            <p className="t-caption px-2 pb-0.5 pt-1 text-fg-3">Переместить в…</p>
            {targets.map((stage) => (
              <button key={stage.key} type="button" className={ITEM} onClick={() => { close(); drag.moveFromMenu(lead, stage.key); }}>
                {stage.title}
              </button>
            ))}
          </>
        ) : null)}
      </TopLayerMenu>
    </div>
  );
}
