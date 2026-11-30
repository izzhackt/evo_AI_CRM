// Группы чек-листа и кольцо сводки «нового вида» «Документов» (вариант B «Живой EVO», 30.11.2026). Чистые правила без
// React: какой документ в какой группе, порядок групп на экране и дуг кольца, первая фраза подсказки для строки.
import type { StudentPortalDocument } from "@/domain/portal-source";

/** fix - нужно исправить (исправить или отклонён), review - на проверке, missing - не загружен, approved - принят. */
export type ChecklistGroup = "fix" | "review" | "missing" | "approved";

/** Порядок групп на экране: сначала то, что ждёт студента, принятое последним. */
export const GROUP_ORDER: readonly ChecklistGroup[] = ["fix", "review", "missing", "approved"];
/** Порядок дуг кольца по часовой стрелке от 12 часов: принято, на проверке, исправить, не загружено. */
export const RING_ORDER: readonly ChecklistGroup[] = ["approved", "review", "fix", "missing"];

export function groupOf(status: StudentPortalDocument["status"]): ChecklistGroup {
  switch (status) {
    case "correction_required":
    case "rejected":
      return "fix";
    case "submitted":
      return "review";
    case "approved":
      return "approved";
    default:
      return "missing";
  }
}

export type GroupCounts = Readonly<Record<ChecklistGroup, number>>;

export function groupCounts(documents: readonly Pick<StudentPortalDocument, "status">[]): GroupCounts {
  const counts: Record<ChecklistGroup, number> = { fix: 0, review: 0, missing: 0, approved: 0 };
  for (const document of documents) counts[groupOf(document.status)] += 1;
  return counts;
}

/**
 * Документы по группам в порядке экрана; пустые группы опускаются. Порядок документов внутри группы - как в чек-листе
 * сервера (куратор ставит его сам).
 */
export function groupDocuments<T extends Pick<StudentPortalDocument, "status">>(documents: readonly T[]): readonly Readonly<{ kind: ChecklistGroup; items: readonly T[] }>[] {
  return GROUP_ORDER.map((kind) => ({ kind, items: documents.filter((document) => groupOf(document.status) === kind) })).filter((group) => group.items.length > 0);
}

/** Дуга кольца: один документ. Углы в градусах от 12 часов по часовой стрелке. */
export type RingArc = Readonly<{ kind: ChecklistGroup; start: number; sweep: number }>;

/** Зазор между дугами, градусы: маленький, но заметный; у длинного списка не больше трети дуги. */
const GAP_DEGREES = 4;

/** По дуге на документ, с зазорами; один документ - целое кольцо без зазора. Пустой список - дуг нет. */
export function ringArcs(counts: GroupCounts): readonly RingArc[] {
  const total = RING_ORDER.reduce((sum, kind) => sum + counts[kind], 0);
  if (total === 0) return [];
  const step = 360 / total;
  const gap = total > 1 ? Math.min(GAP_DEGREES, step / 3) : 0;
  const arcs: RingArc[] = [];
  for (const kind of RING_ORDER) {
    for (let index = 0; index < counts[kind]; index += 1) {
      arcs.push({ kind, start: arcs.length * step + gap / 2, sweep: step - gap });
    }
  }
  return arcs;
}

/** Путь дуги SVG по центру `c`, радиусу `r` и углам дуги. Целое кольцо - две половины (одна дуга в 360° не рисуется). */
export function arcPath(c: number, r: number, arc: Pick<RingArc, "start" | "sweep">): string {
  const point = (degrees: number) => {
    const radians = ((degrees - 90) * Math.PI) / 180;
    return `${(c + r * Math.cos(radians)).toFixed(3)} ${(c + r * Math.sin(radians)).toFixed(3)}`;
  };
  if (arc.sweep >= 359.999) return `M ${point(0)} A ${r} ${r} 0 1 1 ${point(180)} A ${r} ${r} 0 1 1 ${point(0)}`;
  const large = arc.sweep > 180 ? 1 : 0;
  return `M ${point(arc.start)} A ${r} ${r} 0 ${large} 1 ${point(arc.start + arc.sweep)}`;
}

/**
 * Срок документа (правка QA, 30.11.2026). `null` - срока нет или документ принят. `overdue` - срок прошёл, а файл ещё ждут от
 * студента (не загружен, нужно исправить). `inRow` - срок стоит в серой строке вместо даты загрузки и подсказки; у документа на
 * проверке после срока его там нет: файл студент уже прислал, и «просрочено» было бы ложной тревогой.
 */
export function documentDue(document: Pick<StudentPortalDocument, "status" | "deadline">, nowMs: number): Readonly<{ overdue: boolean; inRow: boolean }> | null {
  if (document.deadline === null || document.status === "approved") return null;
  const at = Date.parse(document.deadline);
  if (!Number.isFinite(at)) return null;
  const passed = at < nowMs;
  const waiting = groupOf(document.status) !== "review";
  return { overdue: passed && waiting, inRow: !passed || waiting };
}

/** Первая фраза подсказки для строки: до точки, «?», «!» или «…», за которыми пробел или конец. Остальное - в листе. */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const match = /^[\s\S]*?[.!?…](?=\s|$)/u.exec(trimmed);
  return match ? match[0] : trimmed;
}
