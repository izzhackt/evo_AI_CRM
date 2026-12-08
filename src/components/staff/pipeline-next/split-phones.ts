/** Номер с маской: «+996 ••• 25 62 82». */
const PHONE = /\+\d{1,3}(?: [•\d]+)+/gu;

export type TextPart = Readonly<{ text: string; phone: boolean }>;

/** Делит строку на обычный текст и номера телефонов (по порядку, без пустых частей). */
export function splitPhones(text: string): readonly TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(PHONE)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), phone: false });
    parts.push({ text: match[0], phone: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), phone: false });
  return parts;
}
