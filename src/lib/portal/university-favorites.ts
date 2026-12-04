/**
 * Чистые помощники избранного каталога (PORT-3b, план §6 «Избранное»,
 * дизайн-контракт §5). Файл клиент-безопасный: без server-only и Supabase.
 *
 * Серверный контракт — миграция 195: student_university_favorites_v1 отдаёт
 * [{institutionId, createdAt}] (только свои записи актора), а
 * student_university_catalog_by_ids_v1 принимает максимум 30 id за вызов —
 * потолок страницы каталога; больший набор читается кусками.
 */
import { universityUuid } from "../platform-university-catalog.ts";

export type UniversityFavorite = Readonly<{
  institutionId: string;
  createdAt: string;
}>;

export type FavoriteActionResult =
  | Readonly<{ ok: true; favored: boolean }>
  | Readonly<{ ok: false }>;

/** Потолок одного вызова by_ids (миграция 195 = LIMIT страницы каталога). */
export const FAVORITES_BY_IDS_CAP = 30;

/**
 * Разбор ответа student_university_favorites_v1: лишние ключи пропускаются,
 * любое другое отклонение формы — null (честная ошибка вместо тихо неполного списка).
 */
export function parseUniversityFavorites(
  value: unknown,
): readonly UniversityFavorite[] | null {
  if (!Array.isArray(value)) return null;
  const favorites: UniversityFavorite[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
    const row = entry as Record<string, unknown>;
    // Терпимое чтение (правило 3 CLAUDE.md): лишние ключи ответа пропускаются.
    if (!Object.hasOwn(row, "institutionId") || !Object.hasOwn(row, "createdAt")) return null;
    const institutionId = universityUuid(row.institutionId);
    if (
      !institutionId
      || favorites.some((favorite) => favorite.institutionId === institutionId)
      || typeof row.createdAt !== "string"
      || !/^\d{4}-\d{2}-\d{2}T/.test(row.createdAt)
      || Number.isNaN(Date.parse(row.createdAt))
    ) return null;
    favorites.push({ institutionId, createdAt: row.createdAt });
  }
  return favorites;
}

/** Куски для by_ids: серверный потолок — 30 id за вызов. */
export function chunkInstitutionIds(
  ids: readonly string[],
  size: number = FAVORITES_BY_IDS_CAP,
): readonly (readonly string[])[] {
  if (size < 1) throw new Error("Chunk size must be positive");
  const chunks: (readonly string[])[] = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  return chunks;
}

/**
 * Разбор ответа student_hidden_university_favorites_v1 (282): число своих
 * избранных вузов, страны которых больше нет в списке продукта. Лишние
 * ключи пропускаются, любое другое отклонение формы даёт null.
 */
export function parseHiddenUniversityFavorites(value: unknown): number | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!Number.isSafeInteger(row.hiddenCount) || (row.hiddenCount as number) < 0) return null;
  return row.hiddenCount as number;
}

/** Разбор ответа set_university_favorite_v1 в результат действия. */
export function parseFavoriteReceipt(value: unknown): FavoriteActionResult {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false };
  }
  const receipt = value as Record<string, unknown>;
  if (typeof receipt.favored !== "boolean" || !universityUuid(receipt.institutionId)) {
    return { ok: false };
  }
  return { ok: true, favored: receipt.favored };
}
