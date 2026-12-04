/**
 * Теги дела (миграция 397, решение владельца 04.12.2026): у китайских дел — имя контрагента (посредника до подачи), как тег
 * в amoCRM. Ключ тега — его id (UUID), имя — оформление; одно имя на организацию без учёта регистра.
 * Чистый модуль без сервера и React: имена функций базы, проверка имени перед записью (строго) и разбор ответов (терпимо:
 * лишние ключи и испорченные элементы пропускаются, а не роняют экран). Импорты внутри src/lib — относительные с `.ts`.
 */

export const CASE_TAG_RPC = {
  add: "case_tag_add_v1",
  remove: "case_tag_remove_v1",
  list: "case_tags_v1",
  boardFacts: "staff_admissions_board_facts_v1",
} as const;

/** Самое длинное имя тега, как в базе (397). */
export const CASE_TAG_NAME_MAX = 60;
/** Сколько дел доска может спросить за раз (как предел доски и функции 397). */
export const ADMISSIONS_BOARD_FACTS_MAX = 400;

export type CaseTag = Readonly<{ id: string; name: string }>;
/** Тег в списке организации: сколько активных дел с ним видит читатель. */
export type CaseTagOption = CaseTag & Readonly<{ cases: number }>;
/** Кабинет дела для фильтра доски: нет кабинета, не входил, входил; null — состояние этому сотруднику не показывается. */
export type AdmissionsBoardCabinet = "none" | "never" | "signed_in";
export type AdmissionsBoardFacts = Readonly<{
  studentCaseId: string;
  tags: readonly CaseTag[];
  openTasks: number;
  cabinet: AdmissionsBoardCabinet | null;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const CONTROL = /[\u0000-\u001f\u007f]/u;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const isCaseTagId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** Имя нового тега перед записью: пробелы по краям убраны, внутри по одному; пусто, длиннее 60 или с управляющим знаком — null. */
export function cleanCaseTagName(raw: unknown): string | null {
  if (typeof raw !== "string" || CONTROL.test(raw)) return null;
  const clean = raw.trim().replace(/\s+/gu, " ");
  return clean.length >= 1 && [...clean].length <= CASE_TAG_NAME_MAX ? clean : null;
}

function parseTag(raw: unknown): CaseTag | null {
  if (!isRecord(raw) || !isCaseTagId(raw.id) || typeof raw.name !== "string") return null;
  const name = cleanCaseTagName(raw.name);
  return name === null ? null : { id: raw.id.toLowerCase(), name };
}

/** Ответ `case_tags_v1`: теги организации по имени; испорченный элемент пропускается. */
export function parseCaseTagOptions(data: unknown): readonly CaseTagOption[] {
  if (!isRecord(data) || !Array.isArray(data.tags)) return [];
  return data.tags.flatMap((raw) => {
    const tag = parseTag(raw);
    if (!tag || !isRecord(raw)) return [];
    const cases = typeof raw.cases === "number" && Number.isSafeInteger(raw.cases) && raw.cases >= 0 ? raw.cases : 0;
    return [{ ...tag, cases }];
  });
}

/** Ответ `staff_admissions_board_facts_v1`: сведения по id дела; дела, которых в ответе нет, база не показала. */
export function parseAdmissionsBoardFacts(data: unknown): ReadonlyMap<string, AdmissionsBoardFacts> {
  const facts = new Map<string, AdmissionsBoardFacts>();
  if (!isRecord(data) || !Array.isArray(data.rows)) return facts;
  for (const raw of data.rows) {
    if (!isRecord(raw) || !isCaseTagId(raw.student_case_id)) continue;
    const studentCaseId = raw.student_case_id.toLowerCase();
    const tags = Array.isArray(raw.tags) ? raw.tags.map(parseTag).filter((tag): tag is CaseTag => tag !== null) : [];
    const openTasks = typeof raw.open_tasks === "number" && Number.isSafeInteger(raw.open_tasks) && raw.open_tasks >= 0 ? raw.open_tasks : 0;
    const cabinet = raw.cabinet === "none" || raw.cabinet === "never" || raw.cabinet === "signed_in" ? raw.cabinet : null;
    facts.set(studentCaseId, { studentCaseId, tags, openTasks, cabinet });
  }
  return facts;
}

export type CaseTagWriteStatus = "saved" | "unchanged" | "forbidden" | "preview" | "invalid" | "not_found" | "request_conflict" | "unavailable";

/** Ответ записи (`case_tag_add_v1` / `case_tag_remove_v1`): изменилось ли и какой тег; иначе — null. */
export function parseCaseTagWrite(data: unknown): Readonly<{ changed: boolean; tag: CaseTag }> | null {
  if (!isRecord(data) || typeof data.changed !== "boolean") return null;
  const tag = parseTag({ id: data.tag_id, name: data.tag_name });
  return tag ? { changed: data.changed, tag } : null;
}

/** Слова итога записи для формы (раздел «Теги» в «Сведениях» дела). */
export function caseTagWriteMessage(status: CaseTagWriteStatus): string | null {
  switch (status) {
    case "saved": case "unchanged": return null;
    case "forbidden": return "Нет права менять теги этого дела.";
    case "preview": return "В просмотре роли теги не меняются.";
    case "invalid": return `Имя тега — от 1 до ${CASE_TAG_NAME_MAX} знаков.`;
    case "not_found": return "Такого тега больше нет. Обновите страницу.";
    case "request_conflict": return "Запрос уже отправлен. Обновите страницу.";
    case "unavailable": return "Не удалось сохранить тег. Повторите.";
  }
}
