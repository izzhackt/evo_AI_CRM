import { source as sourceWord } from "../../../lib/v3/wording.ts";

/**
 * Значок источника лида в «Воронке продаж» (просьба владельца 26.12.2026: «иконку WhatsApp/Instagram, откуда пришли лиды»).
 * Ключ — постоянный код `leads.source_key`, подпись — тот же словарь `wording.ts`, что везде. Значок есть только у каналов,
 * которые что-то говорят менеджеру; «другой источник», «добавлен поступлением» и неизвестный код значка не получают.
 */
export type LeadSourceGlyph = "whatsapp" | "instagram" | "phone" | "website" | "office" | "referral";

const GLYPH: Readonly<Record<string, LeadSourceGlyph>> = Object.freeze({
  whatsapp: "whatsapp",
  whatsapp_manual: "whatsapp",
  instagram: "instagram",
  phone_call: "phone",
  website: "website",
  office: "office",
  referral: "referral",
});

export function leadSourceMark(sourceKey: string | null | undefined): Readonly<{ glyph: LeadSourceGlyph; label: string }> | null {
  const glyph = sourceKey ? GLYPH[sourceKey] : undefined;
  const word = sourceWord(sourceKey);
  if (!glyph || !word) return null;
  return { glyph, label: `Источник: ${word}` };
}
