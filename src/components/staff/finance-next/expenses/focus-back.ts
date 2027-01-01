import type { RefObject } from "react";

/** Окно, открытое из кнопки или меню строки, закрываясь возвращает туда фокус (обработчик `onCloseAutoFocus`). */
export const focusBack = (target: RefObject<HTMLElement | null>) => (event: Event) => {
  if (!target.current?.isConnected) return;
  event.preventDefault();
  target.current.focus();
};
