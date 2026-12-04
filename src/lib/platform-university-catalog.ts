/** Public, source-reviewed catalogue DTO. Never serialize import registry rows. */
import photoLibrary from "./university-photo-library.json" with { type: "json" };
// Предел программ в карточке: тот же, что в SQL (миграция 350); редактор берёт его отсюда.
export const UNIVERSITY_MAX_PROGRAMS = 300;
export const UNIVERSITY_LEVELS = ["language", "foundation", "diploma", "bachelor", "master", "doctorate"] as const;
export type UniversityLevel = (typeof UNIVERSITY_LEVELS)[number];
export const UNIVERSITY_LEVEL_LABELS: Record<UniversityLevel, string> = { language: "Языковой курс", foundation: "Подготовительная программа", diploma: "Диплом", bachelor: "Бакалавриат", master: "Магистратура", doctorate: "Докторантура" };
export const UNIVERSITY_PHOTOS = photoLibrary;
export type UniversityPhotoKey = keyof typeof UNIVERSITY_PHOTOS;
export type UniversityProgram = Readonly<{
  id: string; title: string; level: UniversityLevel; duration: string | null; language: string | null;
  summary: string; sourceUrl: string;
  /** Catalogue intakes were removed (04.12.2026). The key stays because shipped phone apps require it; always empty. */
  intakes: readonly never[];
}>;
export type UniversityContent = Readonly<{
  name: string; country: string; city: string | null; overview: string;
  websiteUrl: string; sourceUrl: string; verifiedOn: string; notes: string;
  photoKey: UniversityPhotoKey | null; programs: readonly UniversityProgram[];
}>;
export type PublishedUniversity = Readonly<{ id: string; version: number; publishedAt: string; content: UniversityContent }>;
/** `intake_ids` only labels old technical drafts that may still wait in the queue; nothing creates them any more. */
export type UniversityReviewKind = "content" | "intake_ids";
export type UniversityDraft = Readonly<{ id: string; institutionId: string | null; baseVersion: number; createdAt: string; status: "draft"; content: UniversityContent; reason: string; reviewKind: UniversityReviewKind }>;
/** Порядок каталога в адресе (`sort=`): без параметра — ближайший срок подачи. */
export const UNIVERSITY_SORTS = ["name", "programs"] as const;
export type UniversitySort = (typeof UNIVERSITY_SORTS)[number];
export type UniversityFilters = Readonly<{ query: string; country: string; level: UniversityLevel | ""; offset: number; sort?: UniversitySort }>;
export type UniversityPage = Readonly<{ items: readonly PublishedUniversity[]; nextOffset: number | null }>;
export type UniversityActionState = Readonly<{ status: "idle" | "saved" | "published" | "rejected" | "invalid" | "forbidden" | "stale" | "request_conflict" | "unavailable"; requestId: string; draftId: string | null; institutionId: string | null }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function universityUuid(value: unknown): string | null { return typeof value === "string" && UUID.test(value) ? value : null; }
/** Lower-case canonical UUID guard shared by the application modules (ids from our own database). */
export function canonicalUuid(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
function object(value: unknown): Record<string, unknown> | null { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
function exact(value: Record<string, unknown>, keys: readonly string[]) { return Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key)); }
/** Терпимое чтение (правило 3 CLAUDE.md): нужные ключи есть, лишние ключи ответа пропускаются. */
function hasKeys(value: Record<string, unknown>, keys: readonly string[]) { return keys.every((key) => Object.hasOwn(value, key)); }
function text(value: unknown, max: number, empty = false): value is string { return typeof value === "string" && (empty || value.trim().length > 0) && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value); }
/** Та же проверка текста карточки для лёгкой строки каталога (`university-list-item.ts`). */
export function universityText(value: unknown, max: number, empty = false): value is string { return text(value, max, empty); }
export function universityDate(value: unknown): value is string { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number(value.slice(0, 4)) > 0 && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value; }
/** Display-only links. No server fetching, credentials, ports or private literals. */
export function universityPublicUrl(value: unknown): value is string {
  if (!text(value, 1000) || !value.startsWith("https://") || /[\s\\#]/.test(value) || /[?&][^=&]*%[^=&]*(?:=|&|$)/.test(value)) return false;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash
    && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)
    && !/\.(?:localhost|local|internal|test|invalid|example)$/.test(url.hostname)
    && ![...url.searchParams.keys()].some((key) => /token|secret|password|auth|api.?key/i.test(key)); } catch { return false; }
}
/** Strict content: the staff editor and save action validate what they write with it. */
export function parseUniversityContent(value: unknown): UniversityContent | null { return universityContent(value, false); }
/**
 * Content inside a read response (student catalog, preparations, favourites):
 * the same value rules, unknown extra keys ignored and never copied into the DTO.
 */
export function readUniversityContent(value: unknown): UniversityContent | null { return universityContent(value, true); }
function universityContent(value: unknown, tolerant: boolean): UniversityContent | null {
  const fits = tolerant ? hasKeys : exact;
  const row = object(value);
  if (!row || !fits(row, ["name", "country", "city", "overview", "websiteUrl", "sourceUrl", "verifiedOn", "notes", "photoKey", "programs"])) return null;
  if (!text(row.name, 300) || !text(row.country, 2) || !/^[A-Z]{2}$/.test(row.country)
    || !(row.city === null || text(row.city, 200)) || !text(row.overview, 1200)
    || !universityPublicUrl(row.websiteUrl) || !universityPublicUrl(row.sourceUrl) || !universityDate(row.verifiedOn)
    || !text(row.notes, 1500, true) || !(row.photoKey === null || (typeof row.photoKey === "string" && Object.hasOwn(UNIVERSITY_PHOTOS, row.photoKey)))
    || !Array.isArray(row.programs) || row.programs.length < 1 || row.programs.length > UNIVERSITY_MAX_PROGRAMS) return null;
  const programs: UniversityProgram[] = [];
  for (const entry of row.programs) {
    const program = object(entry);
    if (!program || !fits(program, ["id", "title", "level", "duration", "language", "summary", "sourceUrl", "intakes"])
      || !text(program.id, 64) || !/^[a-z0-9][a-z0-9-]*$/.test(program.id) || programs.some((p) => p.id === program.id)
      || !text(program.title, 300) || !UNIVERSITY_LEVELS.includes(program.level as UniversityLevel)
      || !(program.duration === null || text(program.duration, 150)) || !(program.language === null || text(program.language, 100))
      || !text(program.summary, 1200, true) || !universityPublicUrl(program.sourceUrl)
      || !Array.isArray(program.intakes) || (!tolerant && program.intakes.length > 0)) return null;
    // Old publications may still carry intakes: a reader ignores them, a writer must send none.
    programs.push({ id: program.id, title: program.title, level: program.level, duration: program.duration, language: program.language, summary: program.summary, sourceUrl: program.sourceUrl, intakes: [] } as UniversityProgram);
  }
  // A closed DTO: no raw source metadata, notes outside these public fields, or authority IDs.
  return { name: row.name, country: row.country, city: row.city, overview: row.overview, websiteUrl: row.websiteUrl, sourceUrl: row.sourceUrl, verifiedOn: row.verifiedOn, notes: row.notes, photoKey: row.photoKey as UniversityPhotoKey | null, programs };
}
export function parseUniversityFilters(params: Record<string, string | string[] | undefined>): UniversityFilters | null {
  if (Object.entries(params).some(([key, value]) => !["q", "country", "level", "offset", "sort"].includes(key) || Array.isArray(value))) return null;
  const query = typeof params.q === "string" ? params.q : "", country = typeof params.country === "string" ? params.country : "", level = typeof params.level === "string" ? params.level : "", rawOffset = typeof params.offset === "string" ? params.offset : "0";
  if (!text(query, 100, true) || (country !== "" && !/^[A-Z]{2}$/.test(country)) || (level !== "" && !UNIVERSITY_LEVELS.includes(level as UniversityLevel)) || !/^(0|[1-9]\d{0,4})$/.test(rawOffset) || Number(rawOffset) > 50000) return null;
  const sort = typeof params.sort === "string" ? params.sort : null;
  if (sort !== null && !UNIVERSITY_SORTS.includes(sort as UniversitySort)) return null;
  return { query, country, level: level as UniversityFilters["level"], offset: Number(rawOffset), ...(sort ? { sort: sort as UniversitySort } : {}) };
}
/** A published-catalog page is always a read response: extra keys are ignored at every level. */
export function parseUniversityPage(value: unknown): UniversityPage | null {
  const page = object(value);
  if (!page || !hasKeys(page, ["items", "nextOffset"]) || !Array.isArray(page.items) || page.items.length > 30 || !(page.nextOffset === null || (Number.isSafeInteger(page.nextOffset) && Number(page.nextOffset) >= 0 && Number(page.nextOffset) <= 50030))) return null;
  const items: PublishedUniversity[] = [];
  for (const entry of page.items) {
    const row = object(entry), content = readUniversityContent(row?.content), id = universityUuid(row?.id);
    if (!row || !hasKeys(row, ["id", "version", "publishedAt", "content"]) || !id || items.some((item) => item.id === id) || !content || !Number.isSafeInteger(row.version) || Number(row.version) < 1 || typeof row.publishedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(row.publishedAt) || Number.isNaN(Date.parse(row.publishedAt))) return null;
    items.push({ id, version: row.version as number, publishedAt: row.publishedAt, content });
  }
  return { items, nextOffset: page.nextOffset as number | null };
}
export function parseUniversityDrafts(value: unknown): readonly UniversityDraft[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const drafts: UniversityDraft[] = [];
  for (const entry of value) {
    const row = object(entry), content = readUniversityContent(row?.content), id = universityUuid(row?.id);
    const reviewKind = row?.reviewKind;
    if (!row || !exact(row, ["id", "institutionId", "baseVersion", "createdAt", "content", "reason", "status", "reviewKind"]) || !["content", "intake_ids"].includes(reviewKind as string) || !id || drafts.some((draft) => draft.id === id) || !content || !(row.institutionId === null || universityUuid(row.institutionId)) || !Number.isSafeInteger(row.baseVersion) || Number(row.baseVersion) < 0 || !text(row.reason, 500) || row.status !== "draft" || typeof row.createdAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(row.createdAt) || Number.isNaN(Date.parse(row.createdAt))) return null;
    if (reviewKind === "intake_ids" && (!row.institutionId || Number(row.baseVersion) < 1)) return null;
    drafts.push({ id, institutionId: row.institutionId as string | null, baseVersion: row.baseVersion as number, createdAt: row.createdAt, content, reason: row.reason, status: "draft", reviewKind: reviewKind as UniversityReviewKind });
  }
  return drafts;
}
