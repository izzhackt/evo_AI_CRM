"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { replaceSearchParam } from "@/lib/live-search-url";
import { DEFAULT_STAGE_VIEW, parseStageView, stageViewParam, toggleAllStageTicks, toggleStageTick, type StageTick, type StageView } from "@/lib/v3/pipeline-stage-ticks";

const viewAt = (address: string | null) => parseStageView(address) ?? DEFAULT_STAGE_VIEW;

/**
 * Отмеченные этапы. Галочка ставится сразу, адрес меняется без запроса к серверу (`replaceSearchParam`), а Next.js доносит новый адрес чуть
 * позже. Пока адрес догоняет последнюю галочку, верить надо ей: иначе быстрая вторая галочка на миг пропадала бы. Поэтому адрес из Next.js
 * берётся, только когда он уже совпал со строкой браузера, — так приходят и чип, «Сбросить», «Назад».
 */
export function useStageTicks(hasUnsorted: boolean) {
  const address = useSearchParams()?.get("stage") ?? null;
  const [view, setView] = useState<StageView>(() => viewAt(address));
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("stage") !== address) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- адрес браузера — внешняя система: Next.js пишет его после отрисовки, раньше сверить нельзя
    setView((current) => (stageViewParam(current) === address ? current : viewAt(address)));
  }, [address]);
  // Отправная точка — строка браузера, а не отрисованное состояние: она меняется сразу, и две галочки до перерисовки обе остаются.
  const change = (step: (current: StageView) => StageView) => {
    const next = step(viewAt(new URLSearchParams(window.location.search).get("stage")));
    setView(next);
    replaceSearchParam("stage", stageViewParam(next) ?? "");
  };
  return {
    view,
    param: stageViewParam(view),
    toggle: (key: StageTick) => change((current) => toggleStageTick(current, key, hasUnsorted)),
    toggleAll: () => change(toggleAllStageTicks),
  };
}
