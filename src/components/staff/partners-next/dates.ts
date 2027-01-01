import { salesDay } from "@/lib/sales-register-view";
import { chatDayKey, chatDayLabel } from "@/lib/v3/whatsapp-chat";

/** Дата «ДД.ММ», другой год «ДД.ММ.ГГ» (DESIGN.md); день — по Бишкеку. */
export function shortDay(at: string, nowIso: string): string {
  return salesDay(chatDayKey(at), Number(chatDayKey(nowIso).slice(0, 4)));
}

/** То же, но сегодняшний и вчерашний день — словом. */
export function dayWord(at: string, nowIso: string): string {
  const label = chatDayLabel(at, nowIso);
  return label === "Сегодня" || label === "Вчера" ? label : shortDay(at, nowIso);
}
