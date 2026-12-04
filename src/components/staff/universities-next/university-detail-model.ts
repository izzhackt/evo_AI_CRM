/** Карточка университета в «Новом виде»: клиентский вид получает готовые слова и программы без наборов (наборов в каталоге нет). */
import type { UniversityContent } from "@/lib/platform-university-catalog";
import { UNIVERSITY_LEVEL_LABELS } from "@/lib/platform-university-catalog";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { formatCatalogueDay, programsWord } from "@/lib/v3/university-view";

import type { ProgramView } from "./university-detail-types";

export function universityPlaceText(content: Pick<UniversityContent, "country" | "city" | "programs">, country: string): string {
  const count = content.programs.length;
  return `${country}${content.city ? ` · ${content.city}` : ""} · ${count} ${programsWord(count)}`;
}

export function universityPrograms(content: UniversityContent): ProgramView[] {
  return content.programs.map((program) => ({
    id: program.id,
    title: program.title,
    level: UNIVERSITY_LEVEL_LABELS[program.level],
    levelKey: program.level,
    duration: program.duration,
    language: program.language,
    summary: program.summary,
    sourceUrl: program.sourceUrl,
  }));
}

/**
 * Описание вуза для «Об университете» без служебной фразы «В каталоге N программ: языковые 1, foundation 1, …» (25.11.2026):
 * её дописывал импорт каталога, а те же числа по уровням стоят рядом — в списке программ со счётчиками. В модели текст прежний.
 */
export function universityOverviewText(overview: string): string {
  const text = overview.replace(/\s*В каталоге \d+ программ[^.]*\.(?=\s|$)/gu, "").trim();
  return text === "" ? overview : text;
}

export function universityVerified(content: Pick<UniversityContent, "verifiedOn">, now: Date) {
  return { dateTime: content.verifiedOn, text: formatCatalogueDay(content.verifiedOn, dayInOrganizationTimezone(now)) };
}
