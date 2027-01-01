/** Слова «Маркетинга», общие для экрана и отчёта агента: одна таблица, а не две. */
import { source as sourceWord } from "./v3/wording.ts";

// Ручной и автоматический WhatsApp — одна строка (план «Маркетинга» §3.1); «платформа» по словарю продукта — «Портал».
const CONNECTION_OVERRIDES: Readonly<Record<string, string>> = { whatsapp_manual: "WhatsApp", platform_application: "Анкета в Портале" };

/** Канал связи словом; незнакомый ключ — «Другой источник», а не ключ из базы. */
export function connectionWord(sourceKey: string): string {
  const word = CONNECTION_OVERRIDES[sourceKey] ?? sourceWord(sourceKey) ?? "другой источник";
  return word.charAt(0).toUpperCase() + word.slice(1);
}
