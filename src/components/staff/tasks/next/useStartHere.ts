"use client";

import { useEffect, type RefObject } from "react";

import { typingTarget } from "../../queue/useQueueKeyboard";

/**
 * В обзвоне сменился клиент или показан итог: читалка и клавиатура начинают отсюда, а не с пропавшей кнопки. Заметку, которую в эту минуту
 * пишут в окне звонка, не прерываем.
 */
export function useStartHere(place: RefObject<HTMLElement | null>) {
  useEffect(() => { if (!typingTarget(document.activeElement)) place.current?.focus(); }, [place]);
}
