/**
 * Есть ли в строке хоть один видимый знак. Имя в WhatsApp бывает из одних невидимых знаков (заполнитель хангыля U+3164,
 * пустой Брайль U+2800, вариант начертания U+FE0F): `trim()` их не убирает, и на экране вместо имени пустое место.
 */
const VISIBLE = /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]/u;

export function hasVisibleText(value: string): boolean {
  return VISIBLE.test(value);
}
