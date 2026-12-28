import { useDraggable, useDroppable } from "@dnd-kit/core";
import type { ReactNode } from "react";

import type { PipelineLead, PipelineStage } from "@/components/staff/pipeline-next/types";
import { cn } from "@/lib/utils";
import type { UnsortedLead } from "@/lib/v3/sales-unsorted";

type Source = Readonly<{ kind: "lead"; lead: PipelineLead } | { kind: "unsorted"; lead: UnsortedLead }>;
/** Что несёт карточка, пока её держат: лид, имя для читалки и её же вид. */
export type DraggedLead = Source & Readonly<{ name: string; preview: ReactNode }>;

/**
 * Обёртка карточки, которую можно взять. dnd-kit перерисовывает на каждом шаге всех, кто его слушает, поэтому слушает только эта
 * тонкая обёртка: сама карточка приходит готовой (`children`) и не перерисовывается.
 */
export function DragCard({ id, source, name, enabled, children }: Readonly<{
  id: string; source: Source; name: string; enabled: boolean; children: ReactNode;
}>) {
  const data: DraggedLead = { ...source, name, preview: children };
  const { setNodeRef, listeners, isDragging } = useDraggable({ id, data, disabled: !enabled });
  return (
    <div ref={setNodeRef} {...listeners} data-draggable={enabled ? "" : undefined}
      className={cn(enabled && "cursor-grab active:cursor-grabbing", isDragging && "opacity-40")}>
      {children}
    </div>
  );
}

/** Колонка этапа, в которую бросают карточку. «Переданы» карточек не принимают: у передачи в поступление свой путь. */
export function DropColumn({ stage, className, children }: Readonly<{ stage: PipelineStage; className: string; children: ReactNode }>) {
  const { setNodeRef, isOver, active } = useDroppable({ id: stage.key, data: { title: stage.title }, disabled: stage.terminal });
  const lead = active?.data.current as DraggedLead | undefined;
  const target = isOver && !(lead?.kind === "lead" && lead.lead.stageKey === stage.key);
  return (
    <section ref={setNodeRef} aria-label={stage.title} data-testid="v3-pipeline-column" data-stage={stage.key} data-drop-target={target ? "" : undefined}
      className={cn(className, "rounded-card", target && "outline-2 outline-offset-2 outline-dashed outline-control-edge")}>
      {children}
    </section>
  );
}
