import type { MouseEvent } from "react";

/**
 * Второй щелчок двойного не считается: меню или окно под первым уже закрылось, и он попал бы на кнопку другой строки или следующего
 * клиента. Нажатие с клавиатуры приходит с `detail` 0 и проходит.
 */
export const singleClick = (act: () => void) => (event: MouseEvent): void => {
  if (event.detail < 2) act();
};
