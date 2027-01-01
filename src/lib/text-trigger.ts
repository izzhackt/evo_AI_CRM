/** Открытый «знак + запрос» перед курсором: «/» быстрых ответов, «@» упоминаний командного чата. */
export type TextTrigger = Readonly<{ start: number; end: number; query: string }>;

/** Знак в начале поля или после пробела/перевода строки; запрос — слово без пробелов от знака до курсора. */
export function findTextTrigger(text: string, caret: number, mark: string): TextTrigger | null {
  const end = Math.max(0, Math.min(caret, text.length));
  for (let index = end - 1; index >= 0; index -= 1) {
    const char = text[index];
    if (char === mark) {
      const before = index === 0 ? "" : text[index - 1];
      return before === "" || /\s/u.test(before)
        ? { start: index, end, query: text.slice(index + 1, end) }
        : null;
    }
    if (/\s/u.test(char)) return null;
  }
  return null;
}
