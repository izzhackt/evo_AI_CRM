// Синтетические программы и карточка вуза с ними для проверок подбора и добавления. Названия придуманы; английские названия
// подобраны так, чтобы направление выводилось из них по правилам веба (program-facets.ts).
import type { UniversityLevel, UniversityProgram } from "@web/lib/platform-university-catalog";

import { STUDENT_CASE_ID, uuidN } from "@/test-fixtures/universities";

type Spec = Readonly<{
  id: string;
  title: string;
  level?: UniversityLevel;
  duration?: string | null;
  language?: string | null;
  summary?: string;
}>;

/** Программа в форме строгого разборщика каталога. */
export function program(spec: Spec): UniversityProgram {
  return {
    id: spec.id,
    title: spec.title,
    level: spec.level ?? "bachelor",
    duration: spec.duration === undefined ? "3 года" : spec.duration,
    language: spec.language === undefined ? "Английский" : spec.language,
    summary: spec.summary ?? `Описание программы ${spec.title}.`,
    sourceUrl: `https://example.org/${spec.id}`.replace("example.org", "uni.edu.my"),
    // Наборы каталога убраны (04.12.2026); ключ остаётся пустым, его требуют выпущенные приложения.
    intakes: [],
  };
}

/**
 * Карточка вуза с набором программ в форме `student_university_detail_v1` (поле `preparations` у неё хранит только прежние строки с набором, приложение его не читает) (страна Малайзия, без стоимости и фото). `preparations`:
 * `null` - список не читается, массив - уже добавленные программы этого вуза.
 */
export function detailBody(programs: readonly UniversityProgram[], extra: { preparations?: unknown; id?: string; version?: number } = {}) {
  const id = extra.id ?? uuidN(1);
  return {
    university: {
      id,
      version: extra.version ?? 3,
      publishedAt: "2026-10-01T00:00:00+00:00",
      content: {
        name: "Университет Зета",
        country: "MY",
        city: "Куала-Лумпур",
        overview: "Описание университета для теста.",
        websiteUrl: "https://uni.edu.my/",
        sourceUrl: "https://uni.edu.my/source",
        verifiedOn: "2026-10-01",
        notes: "",
        photoKey: null,
        programs,
      },
    },
    country: { code: "MY", name: { ru: "Малайзия", ky: "Малайзия" } },
    city: null,
    favored: false,
    openConsultation: null,
    preparations: extra.preparations === undefined ? { studentCaseId: STUDENT_CASE_ID, items: [] } : extra.preparations,
    costs: null,
  };
}

/** Все направления и несколько уровней, месяцев и длительностей: 12 программ, на которых видны все поля подбора. */
export function twelvePrograms(): readonly UniversityProgram[] {
  return [
    program({ id: "cs-b", title: "Bachelor of Computer Science", level: "bachelor", duration: "3 года" }),
    program({ id: "ai-m", title: "Master of Artificial Intelligence", level: "master", duration: "2 года" }),
    program({ id: "mba", title: "Master of Business Administration", level: "master", duration: "1,5 года" }),
    program({ id: "fin-b", title: "Bachelor of Finance", level: "bachelor", duration: "3 года" }),
    program({ id: "civil-b", title: "Bachelor of Civil Engineering", level: "bachelor", duration: "4 года" }),
    program({ id: "nurse-d", title: "Diploma in Nursing", level: "diploma", duration: "3 года" }),
    program({ id: "law-b", title: "Bachelor of Laws", level: "bachelor", duration: "4 года" }),
    program({ id: "design-b", title: "Bachelor of Graphic Design", level: "bachelor", duration: "3 года" }),
    program({ id: "fdn", title: "Foundation in Science", level: "foundation", duration: "1 год" }),
    program({ id: "edu-m", title: "Master of Education", level: "master", duration: "2 года" }),
    program({ id: "tour-b", title: "Bachelor of Tourism Management", level: "bachelor", duration: "3 года" }),
    // без известного месяца и длительности: такую программу выбор месяца и длительности не прячет
    program({ id: "unknown-b", title: "Bachelor of Quiet Practice", level: "bachelor", duration: null }),
  ];
}

/** Строка `student_catalog_preparations_v2`: уже добавленная программа (заявка номер n) вуза из `detailBody`. */
export function preparationItem(spec: { n: number; programs: readonly UniversityProgram[]; programId: string; status?: string; id?: string }) {
  const program = spec.programs.find((entry) => entry.id === spec.programId)!;
  return {
    applicationId: uuidN(spec.n, "bbbbbbbb"),
    studentCaseId: STUDENT_CASE_ID,
    institutionId: spec.id ?? uuidN(1),
    programId: program.id,
    publicationId: uuidN(spec.n, "cccccccc"),
    publicationVersion: 3,
    catalogLevel: program.level,
    applicationDegree: program.level,
    selectedAt: "2026-11-09T08:00:00+00:00",
    applicationStatus: spec.status ?? "preparation",
    applicationVersion: "1",
    content: detailBody(spec.programs, { id: spec.id }).university.content,
  };
}

/** Ответ `student_select_catalog_program_v1`: квитанция о выборе (то, что вернул бы сервер на этот запрос). */
export function selectReceipt(item: ReturnType<typeof preparationItem>, args: Record<string, unknown> | undefined) {
  const { applicationStatus, applicationVersion, content, ...binding } = item;
  void applicationStatus;
  void applicationVersion;
  void content;
  return { ...binding, requestId: args?.p_request_id };
}

/** Ответ `student_application_documents_v1` без документов: список документов программы ещё не открыт (`uninitialized`) или требует настройки. */
export function documentsBody(applicationId: string, state: "uninitialized" | "needs_configuration" = "uninitialized") {
  return {
    protocolVersion: 1,
    studentCaseId: STUDENT_CASE_ID,
    applicationId,
    requirements: {
      protocolVersion: 2,
      studentCaseId: STUDENT_CASE_ID,
      applicationId,
      state,
      revisionId: null,
      revisionVersion: null,
      origin: null,
      configurationState: null,
      initializedAt: null,
      configurationReasons: state === "uninitialized" ? [] : ["legacy_case_checklist"],
      items: [],
    },
    items: [],
  };
}

/** Ответ `student_initialize_application_requirements_v1`: список из двух начальных документов EVO открыт. */
export function initializeReceipt(applicationId: string, args: Record<string, unknown> | undefined) {
  return {
    studentCaseId: STUDENT_CASE_ID,
    applicationId,
    requestId: args?.p_request_id,
    revisionId: uuidN(70, "dddddddd"),
    revisionVersion: "1",
    origin: "evo_starter",
    configurationState: "needs_confirmation",
    initializedAt: "2026-11-09T08:00:05+00:00",
    items: [
      { requirementItemId: uuidN(71, "dddddddd"), requirementKey: "evo.photo.v1", documentSlotId: uuidN(72, "dddddddd") },
      { requirementItemId: uuidN(73, "dddddddd"), requirementKey: "evo.passport.v1", documentSlotId: uuidN(74, "dddddddd") },
    ],
  };
}
