import type { CSSProperties, ReactNode } from "react";

import { useBroadcast } from "@/components/staff/pipeline-next/broadcast/broadcast-context";
import { boardExtra } from "@/components/staff/pipeline-next/broadcast/broadcast-model";
import type { PipelineStageKey } from "@/components/staff/pipeline-next/types";

/**
 * Высота всего, что выше доски, с полем страницы под ней: одна строка (уже 58rem — две), а с чипами выбранных фильтров на строку больше.
 * Сообщение над доской («Лид закрыт», лида нет на доске) сюда не входит: пока оно на экране, до нижнего края доски листает сама страница.
 */
const ABOVE = "[--board-above:11.125rem] @[58rem]:[--board-above:7.375rem]";
const ABOVE_WITH_CHIPS = "[--board-above:14.875rem] @[58rem]:[--board-above:11.125rem]";

/**
 * Поле доски. «Все этапы», как в amoCRM (25.12.2026): колонки не уже 15rem, лишние листают вбок. Доска не выше окна, поэтому полоса прокрутки
 * вбок и шапки колонок на виду. Листают и с клавиатуры: карточка с фокусом не прячется под шапкой (`scroll-pt`). `relative` держит внутри доски
 * скрытый текст колонок: без него он растягивал страницу ниже окна. На телефоне этапы идут друг под другом. Выбранный этап — одна колонка во всю ширину.
 */
export function PipelineBoardGrid({ focus, columns, chips, children }: Readonly<{
  focus: PipelineStageKey | "all";
  columns: number;
  /** Над доской стоит строка чипов выбранных фильтров. */
  chips: boolean;
  children: ReactNode;
}>) {
  const all = focus === "all";
  const broadcast = useBroadcast();
  const extra = boardExtra({ strip: Boolean(broadcast?.run.current), bar: Boolean(broadcast?.picks.picking) });
  return (
    <div role="group" aria-label="Воронка продаж" data-testid="v3-pipeline-board" data-focus={focus} style={{ "--board-cols": columns, "--board-extra": extra } as CSSProperties} tabIndex={all ? 0 : undefined}
      className={all ? `${chips ? ABOVE_WITH_CHIPS : ABOVE} relative grid min-w-0 gap-6 @[43.75rem]:scroll-pt-20 @[43.75rem]:max-h-[max(24rem,calc(100dvh-var(--shell-top)-var(--shell-tabbar)-var(--board-above)-var(--board-extra,0px)))] @[43.75rem]:grid-rows-[auto_1fr] @[43.75rem]:gap-x-3 @[43.75rem]:gap-y-2 @[43.75rem]:overflow-auto @[43.75rem]:[grid-template-columns:repeat(var(--board-cols),minmax(15rem,1fr))]` : "grid min-w-0 gap-3"}>
      {children}
    </div>
  );
}
