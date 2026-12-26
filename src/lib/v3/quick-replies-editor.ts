/**
 * Экран «Быстрые ответы» (26.12.2026, миграция 461): тексты и PDF одной папки «Базы знаний». Чистые правила без сервера —
 * ими пользуются экран, действия и маршрут загрузки. Что читать и менять, решает база.
 */

/** Кто видит экран и правит ответы: то же право, что проверяет база. Администратор проходит. */
export const QUICK_REPLIES_EDIT_PERMISSION = "lead.sales.workflow.manage";
export const QUICK_REPLIES_ROUTE = "/quick-replies";
export const QUICK_REPLY_TITLE_LIMIT = 240;
/** Wazzup принимает по API файл до 10 МБ; тот же предел проверяет база. */
export const QUICK_REPLY_PDF_MAX_BYTES = 10_000_000;

export type QuickReplyEntry =
  | Readonly<{ kind: "text"; id: string; version: number; title: string; body: string }>
  | Readonly<{ kind: "pdf"; id: string; version: number; title: string; byteSize: number; sendable: boolean }>;

/** Терпимое чтение: лишние ключи и непонятные строки пропускаются. */
export function parseQuickReplyEntries(value: unknown): QuickReplyEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: QuickReplyEntry[] = [];
  for (const row of value) {
    if (typeof row !== "object" || row === null) continue;
    const { id, kind, title, body, version, byteSize, sendable } = row as Record<string, unknown>;
    if (typeof id !== "string" || typeof title !== "string" || title.trim() === "" || !Number.isSafeInteger(version)) continue;
    const base = { id, title, version: version as number };
    if (kind === "text") entries.push({ kind, ...base, body: typeof body === "string" ? body : "" });
    else if (kind === "pdf") entries.push({ kind, ...base, byteSize: typeof byteSize === "number" ? byteSize : 0, sendable: sendable === true });
  }
  return entries;
}

/** Проверка выбранного файла до отправки на сервер. `null` — подходит. */
export function quickReplyPdfProblem(file: Readonly<{ name: string; type: string; size: number }>): string | null {
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return "Нужен файл PDF.";
  if (file.size === 0) return "Файл пустой.";
  if (file.size > QUICK_REPLY_PDF_MAX_BYTES) return "Файл больше 10 МБ — WhatsApp через Wazzup его не примет.";
  return null;
}

/** Название по имени выбранного файла: без «.pdf». */
export function quickReplyTitleFromFileName(name: string): string {
  return name.replace(/\.pdf$/i, "").replace(/\s+/g, " ").trim().slice(0, QUICK_REPLY_TITLE_LIMIT);
}

export function quickReplySizeLabel(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1).replace(".", ",")} МБ` : `${Math.max(1, Math.round(bytes / 1000))} КБ`;
}

export type QuickReplyFailure =
  | "forbidden" | "conflict" | "not_found" | "invalid" | "not_pdf" | "limit" | "folder" | "infected" | "too_large" | "unavailable";

export const QUICK_REPLY_FAILURE_COPY: Readonly<Record<QuickReplyFailure, string>> = {
  forbidden: "Нет права менять быстрые ответы.",
  conflict: "Ответ уже изменили. Обновите страницу.",
  not_found: "Ответ не найден. Обновите страницу.",
  invalid: "Проверьте название и текст.",
  not_pdf: "Это не PDF. Выберите файл PDF.",
  limit: "Список полон: «/» показывает до 100 текстов и 200 ответов всего. Уберите лишний.",
  folder: "Папки «Быстрые ответы» нет — напишите администратору.",
  infected: "Файл не прошёл проверку на вирусы.",
  too_large: "Файл больше 10 МБ.",
  unavailable: "Не получилось сохранить. Повторите.",
};

export function quickReplyFailure(code: string | undefined): QuickReplyFailure {
  if (code === "42501") return "forbidden";
  if (code === "PT409") return "conflict";
  if (code === "P0002") return "not_found";
  if (code === "54000") return "limit";
  if (code === "55000") return "folder";
  return code?.startsWith("22") ? "invalid" : "unavailable";
}
