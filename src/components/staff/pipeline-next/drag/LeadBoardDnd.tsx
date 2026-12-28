import {
  DndContext, DragOverlay, MouseSensor, pointerWithin, useDndContext, useSensor, useSensors, type Announcements, type CollisionDetection, type DragEndEvent,
} from "@dnd-kit/core";
import type { ReactNode, RefObject } from "react";

import type { DraggedLead } from "@/components/staff/pipeline-next/drag/DragCard";
import type { PlatformSalesStage } from "@/lib/platform-sales-contract";

const nameOf = (data: unknown) => (data as DraggedLead | undefined)?.name ?? "";

/** Слова для читалки, как на доске поступления; «перемещён в …» говорит сама доска, когда сервер подтвердил. */
const ANNOUNCEMENTS: Announcements = {
  onDragStart: ({ active }) => `Лид «${nameOf(active.data.current)}» взят.`,
  onDragOver: ({ over }) => (over ? `Над этапом «${String(over.data.current?.title ?? "")}».` : undefined),
  onDragMove: () => undefined,
  onDragEnd: ({ over }) => (over ? undefined : "Перемещение отменено."),
  onDragCancel: () => "Перемещение отменено.",
};
/**
 * Доска листается вбок у самого края: полоса уже обычной, иначе она ехала бы под карточкой над крайней видимой колонкой. Скорость
 * втрое ниже обычной (не больше 600 px/с): с обычной вся доска пролетала за 0,6 с, и в нужный этап было не попасть.
 */
const AUTO_SCROLL = { threshold: { x: 0.08, y: 0.08 }, acceleration: 3 };

/** Поднятая карточка. Отдельный компонент: доска с сотнями карточек не перерисовывается, когда одну взяли. */
function LiftedCard() {
  const { active } = useDndContext();
  const lead = active?.data.current as DraggedLead | undefined;
  return (
    <DragOverlay dropAnimation={null}>
      {lead ? <div className="cursor-grabbing rounded-ctl shadow-evo-lg" data-testid="v3-pipeline-lifted">{lead.preview}</div> : null}
    </DragOverlay>
  );
}

/**
 * Перетаскивание на доске продаж (`@dnd-kit/core`, как на доске поступления). Мышь: берётся после 6 px, короче — это нажатие. С
 * клавиатуры и с касания этап меняют меню «⋯» карточки (`LeadStageMenu`). Бросок считается, только пока указатель над видимой частью
 * доски: колонка, ушедшая за край, под меню CRM лида не примет.
 */
export function LeadBoardDnd({ boardRef, onDrop, children }: Readonly<{
  boardRef: RefObject<HTMLElement | null>;
  onDrop: (lead: DraggedLead, stage: PlatformSalesStage) => void;
  children: ReactNode;
}>) {
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }));
  const overVisibleBoard: CollisionDetection = (args) => {
    const box = boardRef.current?.getBoundingClientRect();
    const at = args.pointerCoordinates;
    if (!box || !at || at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom) return [];
    return pointerWithin(args);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const lead = active.data.current as DraggedLead | undefined;
    if (lead && over) onDrop(lead, over.id as PlatformSalesStage);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={overVisibleBoard} autoScroll={AUTO_SCROLL} onDragEnd={onDragEnd}
      accessibility={{ announcements: ANNOUNCEMENTS, screenReaderInstructions: { draggable: "" } }}>
      {children}
      <LiftedCard />
    </DndContext>
  );
}
