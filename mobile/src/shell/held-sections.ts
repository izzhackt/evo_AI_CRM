// Разделы, где есть ответы, которых сервер ещё не подтвердил (тест на время CSCA). Их стек не сводят к корню и поверх него
// ничего не открывают: вкладка показывает то место, где студент остановился (`open-section.ts`). Иначе карточка раздела на
// «Учёбе» или «Главной» закрыла бы тест, а закрытый тест досылает ответы только один раз: без связи они пропали бы.
const holds = new Map<string, number>();

/** Удерживать раздел, пока не вызвана возвращённая функция. */
export function holdSection(section: string): () => void {
  holds.set(section, (holds.get(section) ?? 0) + 1);
  return () => {
    holds.set(section, Math.max(0, (holds.get(section) ?? 1) - 1));
  };
}

export const isSectionHeld = (section: string): boolean => (holds.get(section) ?? 0) > 0;
