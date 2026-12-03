/**
 * Кто сделал и какой документ — поля события «Истории» дела (миграция 388). Файл клиент-безопасный: без server-only,
 * без Supabase и без зависимостей, его разбирает и тест на настоящем ответе.
 *
 * `author` есть у каждого события, кроме событий документов у читателя без права на документы: сотрудник (имя из
 * профиля или null), студент (без имени) или автоматика; null — автор неизвестен, экран кто не пишет.
 * `document_detail` — только у событий документов и только у читателя с правом на документы: время события, название
 * пункта, как во вкладке «Документы», и решение проверки (только у проверки версии).
 */

export type CaseEventAuthor =
  | Readonly<{ kind: "staff"; name: string | null }>
  | Readonly<{ kind: "student" }>
  | Readonly<{ kind: "system" }>;

export const CASE_DOCUMENT_REVIEW_DECISIONS = ["approved", "correction_required", "rejected"] as const;
export type CaseDocumentReviewDecision = (typeof CASE_DOCUMENT_REVIEW_DECISIONS)[number];

export type CaseDocumentDetail = Readonly<{
  /** Момент события ISO (время, которое во вкладке «Документы» и так видно этому читателю). */
  at: string;
  title: string | null;
  decision: CaseDocumentReviewDecision | null;
}>;

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;
// Управляющие символы (C0, DEL, C1): такое имя или название сервер уже отдаёт как null; здесь — вторая линия.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function plain(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || CONTROL.test(value)) return null;
  const trimmed = value.trim();
  return trimmed !== "" && trimmed.length <= max ? trimmed : null;
}

/** Разбор поля `author`; незнакомый вид — null (автор не называется), имя не прошло проверку — сотрудник без имени. */
export function parseCaseEventAuthor(value: unknown): CaseEventAuthor | null {
  const row = plain(value);
  if (!row) return null;
  if (row.kind === "staff") return Object.freeze({ kind: "staff", name: text(row.name, 200) });
  if (row.kind === "student") return Object.freeze({ kind: "student" });
  if (row.kind === "system") return Object.freeze({ kind: "system" });
  return null;
}

/** Разбор поля `document_detail`; без верного момента — null (строку нечем поставить во времени). */
export function parseCaseDocumentDetail(value: unknown): CaseDocumentDetail | null {
  const row = plain(value);
  if (!row || typeof row.at !== "string" || !TIMESTAMP.test(row.at) || !Number.isFinite(Date.parse(row.at))) return null;
  const decision = (CASE_DOCUMENT_REVIEW_DECISIONS as readonly unknown[]).includes(row.decision)
    ? row.decision as CaseDocumentReviewDecision : null;
  return Object.freeze({ at: row.at, title: text(row.title, 500), decision });
}
