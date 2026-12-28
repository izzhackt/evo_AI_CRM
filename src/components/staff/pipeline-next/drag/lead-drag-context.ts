import { createContext, useContext } from "react";

import type { PipelineLead, PipelineStage, PipelineStageKey } from "@/components/staff/pipeline-next/types";

export type LeadDragValue = Readonly<{
  /** Карточки сейчас можно двигать: право есть, доска не в просмотре, получателей рассылки не выбирают. */
  enabled: boolean;
  stages: readonly PipelineStage[];
  busy: (leadId: string) => boolean;
  moveFromMenu: (lead: PipelineLead, stage: PipelineStageKey) => void;
}>;

/** `null` — карточка стоит вне доски: не двигается, меню «⋯» нет. */
export const LeadDragContext = createContext<LeadDragValue | null>(null);

export const useLeadDrag = (): LeadDragValue | null => useContext(LeadDragContext);
