import { staffCanAccessRoute } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { parseStageView } from "./pipeline-stage-ticks.ts";

/**
 * Возврат из карточки лида на «Воронку продаж» в то же состояние доски:
 * поиск, отмеченные этапы, срок, ответственный, раскрытые «Переданы» и лид, из
 * карточки которого возвращаются (`lead`; аудит 26.09: карточка вела назад
 * «К списку студентов»). Адрес приходит строкой `?returnTo=` и потому проверяется
 * целиком: только путь доски и только её собственные параметры, каждый не
 * больше одного раза, со значениями, которые доска сама принимает.
 */
export const PIPELINE_PATH = "/pipeline";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001F\u007F]/u;
const CLOSED_CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const VALID: Readonly<Record<string, (value: string) => boolean>> = Object.freeze({
  q: (value) => value.length <= 200 && !CONTROL.test(value),
  stage: (value) => parseStageView(value) !== null,
  due: (value) => ["all", "overdue", "today", "unscheduled"].includes(value),
  assignment: (value) => ["all", "mine", "unassigned"].includes(value),
  owner: (value) => UUID.test(value),
  handed: (value) => value === "all",
  lead: (value) => UUID.test(value),
  // Партнёр, из «Партнёров» которого вернулись: доска отмечает его карточку (01.01.2027).
  partner: (value) => UUID.test(value),
  // «Закрытые лиды» (246): вид и курсор его страниц.
  view: (value) => value === "closed",
  cursor: (value) => CLOSED_CURSOR.test(value),
});

/** Адрес доски из её текущих параметров; чужие параметры не переносятся. */
export function pipelineReturnHref(search: Readonly<{ toString(): string }> | null | undefined): string {
  const current = new URLSearchParams(search?.toString() ?? "");
  const kept = new URLSearchParams();
  for (const [key, value] of current) {
    if (Object.hasOwn(VALID, key) && !kept.has(key) && value !== "" && VALID[key](value)) kept.set(key, value);
  }
  const query = kept.toString();
  return query ? `${PIPELINE_PATH}?${query}` : PIPELINE_PATH;
}

/** Ссылка на карточку лида с возвратом на доску. */
export function withPipelineReturn(href: string, returnTo: string): string {
  return `${href}${href.includes("?") ? "&" : "?"}returnTo=${encodeURIComponent(returnTo)}`;
}

/** Проверенный адрес доски или null: чужой путь, параметр или значение — отказ. */
export function parsePipelineReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1600 || !/^\/pipeline(?:\?|$)/u.test(value)) return null;
  try {
    const url = new URL(value, "https://internal.invalid");
    if (url.pathname !== PIPELINE_PATH || url.hash || url.origin !== "https://internal.invalid") return null;
    const seen = new Set<string>();
    for (const [key, raw] of url.searchParams) {
      if (!Object.hasOwn(VALID, key) || seen.has(key) || raw === "" || !VALID[key](raw)) return null;
      seen.add(key);
    }
    const query = url.searchParams.toString();
    return query ? `${PIPELINE_PATH}?${query}` : PIPELINE_PATH;
  } catch {
    return null;
  }
}

/** Возврат на воронку — только тому, кому она открыта: куратора (28.12.2026) присланная ссылка привела бы в «Нет доступа». */
export function pipelineReturnFor(actor: ActivePlatformActor, value: unknown): string | null {
  return staffCanAccessRoute(actor, PIPELINE_PATH) ? parsePipelineReturnTo(value) : null;
}

/** Проверенный адрес возврата ведёт на «Закрытые лиды» (`?view=closed`, 246). */
export function isClosedLeadsReturn(returnTo: string): boolean {
  return new URL(returnTo, "https://internal.invalid").searchParams.get("view") === "closed";
}
