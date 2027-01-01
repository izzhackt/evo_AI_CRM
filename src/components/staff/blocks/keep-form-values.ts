/**
 * React 19 сбрасывает `<form action>` (`form.reset()`) после любого ответа действия — и после отказа тоже: список и галочка
 * показывают, а следующее нажатие отправляет первый вариант вместо выбранного, приложенный файл пропадает. `ref={keepFormValues}`
 * оставляет введённое. Где после успеха форму нужно очистить, её пересоздают (`key`).
 *
 * Только постоянная функция: ref, объявленный прямо в разметке, React снимает до сброса и вешает после него.
 */
export function keepFormValues(form: HTMLFormElement | null) {
  if (!form) return undefined;
  const keep = (event: Event) => event.preventDefault();
  form.addEventListener("reset", keep);
  return () => form.removeEventListener("reset", keep);
}
