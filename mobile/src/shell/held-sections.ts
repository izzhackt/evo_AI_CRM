// Разделы, где есть ответы, которых сервер ещё не подтвердил (тест на время CSCA). Пока раздел удерживается, переход в него не
// сводит стек к корню и ничего не кладёт поверх: открывается то место, где студент остановился. Иначе карточка раздела закрыла бы
// тест, а строка даты на «Главной» спрятала бы его под второй главной раздела; закрытый же тест досылает ответы только один раз.
const holds = new Map<string, readonly (() => void)[]>();

/** Удерживать раздел, пока не вызвана возвращённая функция. `show` открывает его вкладку как есть. */
export function holdSection(section: string, show: () => void): () => void {
  holds.set(section, [...(holds.get(section) ?? []), show]);
  return () => {
    holds.set(section, (holds.get(section) ?? []).filter((entry) => entry !== show));
  };
}

export const isSectionHeld = (section: string): boolean => (holds.get(section)?.length ?? 0) > 0;

/** Показать удерживаемый раздел. `false`: раздел свободен, переход идёт обычным путём. */
export function showHeldSection(section: string): boolean {
  const show = holds.get(section)?.at(-1);
  if (!show) return false;
  show();
  return true;
}
