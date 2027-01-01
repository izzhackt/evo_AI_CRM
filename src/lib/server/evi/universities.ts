import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  parseUniversityPage,
  UNIVERSITY_LEVEL_LABELS,
  UNIVERSITY_LEVELS,
  type UniversityLevel,
  type UniversityProgram,
} from "../../platform-university-catalog.ts";
import { PROGRAM_FIELDS, programField, programFields, type ProgramField } from "../../portal/program-facets.ts";
import { formatMinorAmount, formatUsd } from "../../portal/university-costs.ts";
import { chunkInstitutionIds } from "../../portal/university-favorites.ts";
import {
  parseStudentUniversityDetail,
  parseStudentUniversityIndexResponse,
  type CostRow,
} from "../../portal/university-index.ts";
import { searchLevel } from "../../search-match.ts";
import { STUDY_COUNTRY_CODES, studyCountryName } from "../../study-countries.ts";

/*
 * Поиск по каталогу вузов для Эви: вместо списка вузов в промте, чтобы цифры были из базы на сегодня (задание владельца
 * 31.12.2026). Читает тот же опубликованный каталог, что ученик видит в разделе «Университеты», правами ЭТОГО ученика
 * (RPC каталога, миграции 195 и 283). Краткие карточки и программы одинаковы для всех учеников организации и не содержат
 * личных данных, поэтому держатся в памяти процесса 10 минут. Страница вуза (цены) читается каждый раз: в её ответе есть
 * личное (избранное, заявки, выбранные программы) — в модель уходят только карточка вуза, программы и опубликованные цены.
 */

export type EviUniversity = Readonly<{
  id: string;
  name: string;
  country: string;
  city: string | null;
  /** Названия города на русском, кыргызском и как в карточке — для поиска по любому написанию. */
  cityAliases: readonly string[];
  programs: readonly UniversityProgram[];
}>;
export type EviCatalog = Readonly<{ universities: readonly EviUniversity[] }>;

export class EviCatalogError extends Error {
  constructor() {
    super("University catalogue is unavailable.");
    this.name = "EviCatalogError";
  }
}

const TTL_MS = 10 * 60_000;
const SEARCH_RESULTS = 8;
const SEARCH_EXAMPLES = 3;
const DETAIL_PROGRAMS = 12;
const DETAIL_TUITION_ROWS = 10;
const DETAIL_OTHER_ROWS = 8;
const OVERVIEW_CHARS = 600;

const snapshots = new Map<string, Readonly<{ at: number; catalog: Promise<EviCatalog> }>>();

/** Только для проверок. */
export function resetEviUniversityCatalog(): void {
  snapshots.clear();
}

async function rpc(client: SupabaseClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.schema("platform").rpc(name, args);
  if (error) throw new EviCatalogError();
  return data;
}

async function loadCatalog(client: SupabaseClient): Promise<EviCatalog> {
  const response = parseStudentUniversityIndexResponse(await rpc(client, "student_university_index_v1", { p_known_version: null }));
  if (!response || response.notModified) throw new EviCatalogError();
  const { universities, cities } = response.index;
  const pages = await Promise.all(chunkInstitutionIds(universities.map((item) => item.id)).map(async (ids) => {
    const page = parseUniversityPage(await rpc(client, "student_university_catalog_by_ids_v1", { p_institution_ids: [...ids] }));
    if (!page) throw new EviCatalogError();
    return page.items;
  }));
  const content = new Map(pages.flat().map((item) => [item.id, item.content]));
  const cityByKey = new Map(cities.map((city) => [`${city.country}:${city.key}`, city]));
  return {
    universities: universities.flatMap((item) => {
      const card = content.get(item.id);
      if (!card) return [];
      const city = item.cityKey ? cityByKey.get(`${item.country}:${item.cityKey}`) : undefined;
      const label = city?.name.ru ?? item.cityLabel ?? card.city;
      return [{
        id: item.id,
        name: item.name,
        country: item.country,
        city: label,
        cityAliases: [city?.name.ru, city?.name.ky, item.cityLabel, card.city].filter((value): value is string => Boolean(value)),
        programs: card.programs,
      }];
    }),
  };
}

export function readEviUniversityCatalog(client: SupabaseClient, organizationId: string, now = Date.now()): Promise<EviCatalog> {
  const known = snapshots.get(organizationId);
  if (known && now - known.at < TTL_MS) return known.catalog;
  const catalog = loadCatalog(client);
  const entry = { at: now, catalog };
  snapshots.set(organizationId, entry);
  // Неудачное чтение не кешируется: следующий вопрос прочитает заново.
  catalog.catch(() => { if (snapshots.get(organizationId) === entry) snapshots.delete(organizationId); });
  return catalog;
}

export type EviSearchInput = Readonly<{
  country?: string;
  city?: string;
  field?: ProgramField;
  level?: UniversityLevel;
  language?: "english" | "chinese";
  text?: string;
}>;

const LANGUAGE_PATTERN = { english: /англ|english/iu, chinese: /кита|chinese/iu } as const;
/** Направление выводится из названия программы, а название говорит не всё (Mass Communication — «общество», хотя это и медиа). */
const FIELD_MISS_HINT = "По этому направлению ничего не нашлось. Программа может стоять в соседнем: поищи без field, словом из названия на английском (text), например design, game, tourism.";
const TEXT_MISS_HINT = "По этому text ни одна программа вуза не подошла. Названия программ на английском: возьми другое слово или посмотри вуз без text.";
const MORE_PRICES_NOTE = "Цены есть и сверх показанных (moreTuitionRows): они не вошли в выдачу. Сузь text до слова из названия программы или отправь ученика на страницу вуза. Не говори, что цены нет.";

function countryName(code: string): string {
  return studyCountryName(code, "ru") ?? code;
}

function programLine(program: UniversityProgram): string {
  return [program.title, UNIVERSITY_LEVEL_LABELS[program.level], program.language ?? "язык не указан", program.duration]
    .filter(Boolean).join(" · ");
}

/**
 * Программы вуза под фильтры; `stated` — язык в карточке совпал, а не просто не указан; `main` — направление запроса
 * у программы главное, а не одно из названных.
 */
function matchPrograms(university: EviUniversity, input: EviSearchInput) {
  const byName = input.text !== undefined && searchLevel(input.text, university.name) !== null;
  return university.programs.flatMap((program) => {
    if (input.field !== undefined && !programFields(program.title).includes(input.field)) return [];
    if (input.level !== undefined && program.level !== input.level) return [];
    let stated = true;
    if (input.language !== undefined) {
      if (program.language === null) stated = false;
      else if (!LANGUAGE_PATTERN[input.language].test(program.language)) return [];
    }
    if (input.text !== undefined && !byName && searchLevel(input.text, program.title) === null) return [];
    return [{ program, stated, main: input.field === undefined || programField(program.title) === input.field }];
  });
}

/** Без страны в запросе — по очереди из каждой, чтобы выдача не состояла из одной самой большой. */
function spreadByCountry<T extends Readonly<{ university: EviUniversity }>>(items: readonly T[]): T[] {
  const queues = new Map<string, T[]>();
  for (const item of items) queues.set(item.university.country, [...(queues.get(item.university.country) ?? []), item]);
  const lists = [...queues.values()];
  const shown: T[] = [];
  for (let round = 0; shown.length < SEARCH_RESULTS && lists.some((list) => list[round]); round += 1) {
    for (const list of lists) if (list[round] && shown.length < SEARCH_RESULTS) shown.push(list[round]);
  }
  return shown;
}

function countByCountry(items: readonly Readonly<{ university: EviUniversity }>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { university } of items) counts[countryName(university.country)] = (counts[countryName(university.country)] ?? 0) + 1;
  return counts;
}

export function searchEviUniversities(catalog: EviCatalog, input: EviSearchInput) {
  const programFilters = input.field !== undefined || input.level !== undefined || input.language !== undefined || input.text !== undefined;
  const found = catalog.universities.flatMap((university) => {
    if (input.country !== undefined && university.country !== input.country) return [];
    if (input.city !== undefined && searchLevel(input.city, ...university.cityAliases) === null) return [];
    const programs = matchPrograms(university, input);
    if (programFilters && programs.length === 0) return [];
    return [{ university, programs: [...programs].sort((a, b) => Number(b.stated) - Number(a.stated) || Number(b.main) - Number(a.main)) }];
  });
  // Сначала вузы, где язык подтверждён карточкой, потом где больше программ с этим направлением как главным; дальше — где
  // больше программ с подтверждённым языком и вообще, потом по названию.
  const mainCount = (item: (typeof found)[number]) => item.programs.filter((program) => program.main).length;
  const statedCount = (item: (typeof found)[number]) => item.programs.filter((program) => program.stated).length;
  found.sort((a, b) => Number(statedCount(b) > 0) - Number(statedCount(a) > 0)
    || mainCount(b) - mainCount(a)
    || statedCount(b) - statedCount(a)
    || b.programs.length - a.programs.length
    || a.university.name.localeCompare(b.university.name));
  // Язык в запросе: «нашлось» — только там, где он назван в карточке. Где не указан — это не «да», такие вузы идут отдельно.
  const byLanguage = input.language !== undefined;
  const confirmed = byLanguage ? found.filter((item) => statedCount(item) > 0) : found;
  const unstated = byLanguage ? found.filter((item) => statedCount(item) === 0) : [];
  const shown = input.country === undefined ? [...spreadByCountry(confirmed), ...spreadByCountry(unstated)] : found;
  return {
    found: confirmed.length,
    byCountry: countByCountry(confirmed),
    ...(byLanguage ? { languageNotStated: { found: unstated.length, byCountry: countByCountry(unstated) } } : {}),
    ...(found.length === 0 && input.field !== undefined ? { hint: FIELD_MISS_HINT } : {}),
    universities: shown.slice(0, SEARCH_RESULTS).map((item) => ({
      id: item.university.id,
      name: item.university.name,
      country: countryName(item.university.country),
      city: item.university.city,
      matchingPrograms: item.programs.length,
      ...(byLanguage ? { languageConfirmedPrograms: statedCount(item) } : {}),
      examples: item.programs.slice(0, SEARCH_EXAMPLES).map(({ program }) => programLine(program)),
    })),
  };
}

const PERIOD_LABELS = {
  year: "в год", semester: "за семестр", month: "в месяц", week: "в неделю", day: "в день", once: "разово", program: "за всю программу",
} as const;
const KIND_LABELS = {
  tuition: "обучение", accommodation: "жильё", application_fee: "взнос за подачу", insurance: "страховка", other: "другое",
} as const;
/** Код языка обучения в строке цен («en», «zh»); незнакомый код уходит как есть. */
const TEACHING_LANGUAGE_LABELS: Readonly<Record<string, string>> = { en: "на английском", zh: "на китайском" };

function costLine(row: CostRow, programs: ReadonlyMap<string, string>): string {
  const amount = formatMinorAmount(row.amountMinMinor, row.exponent, "ru")
    + (row.amountMaxMinor === null ? "" : `–${formatMinorAmount(row.amountMaxMinor, row.exponent, "ru")}`);
  const usd = row.usdApproxMin === null || row.currency === "USD" ? null
    : `≈ $${formatUsd(row.usdApproxMin, "ru")}${row.usdApproxMax === null ? "" : `–${formatUsd(row.usdApproxMax, "ru")}`}`;
  return [
    KIND_LABELS[row.kind],
    row.studyLevel === null ? null : UNIVERSITY_LEVEL_LABELS[row.studyLevel],
    row.programId === null ? null : programs.get(row.programId) ?? null,
    row.teachingLanguage === null ? null : TEACHING_LANGUAGE_LABELS[row.teachingLanguage] ?? row.teachingLanguage,
    `${amount} ${row.currency} ${PERIOD_LABELS[row.period]}`,
    usd,
    row.academicYear,
    row.note?.ru ?? null,
  ].filter(Boolean).join(" · ");
}

/** Карточка вуза для модели: программы и цены. Личные поля ответа (избранное, заявки, выбор) сюда не попадают. */
export async function readEviUniversityDetails(
  client: SupabaseClient,
  universityId: string,
  filters: Readonly<{ field?: ProgramField; level?: UniversityLevel; text?: string }> = {},
) {
  const detail = parseStudentUniversityDetail(await rpc(client, "student_university_detail_v1", { p_institution_id: universityId }), universityId);
  if (!detail) throw new EviCatalogError();
  const { content } = detail.university;
  const main = (program: UniversityProgram) => filters.field === undefined || programField(program.title) === filters.field;
  // С text совпавшее целиком идёт раньше похожего: иначе общее название («Master of Science») вытеснит нужную строку за
  // предел выдачи.
  const closeness = (program: UniversityProgram) => (filters.text === undefined ? 0 : searchLevel(filters.text, program.title));
  const programs = content.programs.flatMap((program) => {
    if (filters.field !== undefined && !programFields(program.title).includes(filters.field)) return [];
    if (filters.level !== undefined && program.level !== filters.level) return [];
    const match = closeness(program);
    return match === null ? [] : [{ program, match }];
  }).sort((a, b) => a.match - b.match || Number(main(b.program)) - Number(main(a.program))).map(({ program }) => program);
  const titles = new Map(content.programs.map((program) => [program.id, program.title]));
  const order = new Map(programs.map((program, index) => [program.id, index]));
  const rows = (detail.costs?.rows ?? []).filter((row) => (
    (filters.level === undefined || row.studyLevel === null || row.studyLevel === filters.level)
    && (row.programId === null || order.has(row.programId))
  ));
  // С text цены найденных программ идут в порядке программ, общие цены вуза — после них.
  const place = (row: CostRow) => (row.programId === null ? programs.length : order.get(row.programId) ?? programs.length);
  if (filters.text !== undefined) rows.sort((a, b) => place(a) - place(b));
  const tuition = rows.filter((row) => row.kind === "tuition");
  const other = rows.filter((row) => row.kind !== "tuition");
  return {
    id: detail.university.id,
    name: content.name,
    country: detail.country.name.ru,
    city: detail.city?.name.ru ?? content.city,
    overview: content.overview.slice(0, OVERVIEW_CHARS),
    checkedOn: content.verifiedOn,
    ...(filters.text !== undefined && programs.length === 0 ? { hint: TEXT_MISS_HINT } : {}),
    programsTotal: programs.length,
    programs: programs.slice(0, DETAIL_PROGRAMS).map(programLine),
    costs: rows.length === 0 ? null : {
      tuition: tuition.slice(0, DETAIL_TUITION_ROWS).map((row) => costLine(row, titles)),
      moreTuitionRows: Math.max(0, tuition.length - DETAIL_TUITION_ROWS),
      ...(tuition.length > DETAIL_TUITION_ROWS ? { note: MORE_PRICES_NOTE } : {}),
      other: other.slice(0, DETAIL_OTHER_ROWS).map((row) => costLine(row, titles)),
    },
  };
}

const FIELD_HINT = "it — информатика, business — бизнес и экономика, engineering — инженерия, medicine — медицина и здоровье, law — право, design — дизайн, искусство и медиа, education — педагогика, science — естественные науки и математика, social — языки, психология, общество и международные отношения, hospitality — туризм, отели и кулинария";
const LEVEL_VALUES = [...UNIVERSITY_LEVELS];

/** Инструменты Эви. Порядок и тексты не меняются от запроса к запросу: вместе с системным промтом это кешируемое начало. */
export const EVI_TOOLS = [
  {
    name: "search_universities",
    description: "Поиск по опубликованному каталогу вузов EVO — тому же, что ученик видит в разделе «Университеты». Вызывай, когда речь о том, где учиться: страна, город, направление, уровень, язык обучения, название вуза. Все поля необязательны; чем их меньше, тем шире выдача. Названия программ в каталоге на английском, поэтому text пиши по-английски. Если задан language: found и byCountry — только вузы, где этот язык назван в карточке; languageNotStated — вузы, где подходящие программы есть, а язык не указан: не говори, что там учат на этом языке, скажи, что это надо уточнить.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        country: { type: "string", enum: [...STUDY_COUNTRY_CODES], description: "Код страны: CN Китай, MY Малайзия, AE ОАЭ, TR Турция, IT Италия, CZ Чехия, PL Польша, AT Австрия, DE Германия" },
        city: { type: "string", description: "Город на любом языке" },
        field: { type: "string", enum: PROGRAM_FIELDS.filter((field) => field !== "other"), description: `Направление: ${FIELD_HINT}` },
        level: { type: "string", enum: LEVEL_VALUES, description: "Уровень: language — языковой курс, foundation — подготовительный год, bachelor — бакалавриат, master — магистратура" },
        language: { type: "string", enum: ["english", "chinese"], description: "Язык обучения" },
        text: { type: "string", description: "Слово из названия программы на английском (например psychology, game; реклама — advertising; медиа — mass communication, journalism; интерфейсы — multimedia) или название вуза" },
      },
    },
  },
  {
    name: "university_details",
    description: "Программы и опубликованные цены (обучение, жильё, взносы) одного вуза по его id из search_universities. Вызывай, когда спрашивают про стоимость, общежитие или программы конкретного вуза. field, level и text сужают и программы, и цены. Выдача ограничена: moreTuitionRows больше нуля значит, что цена есть, но не вошла, — спроси про одну программу через text или отправь на страницу вуза, а не говори, что цены нет.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["universityId"],
      properties: {
        universityId: { type: "string", description: "id вуза из search_universities" },
        field: { type: "string", enum: PROGRAM_FIELDS.filter((field) => field !== "other") },
        level: { type: "string", enum: LEVEL_VALUES },
        text: { type: "string", description: "Слово из названия программы на английском (например accounting, computer science): останутся эти программы и их цены" },
      },
    },
  },
] as const;

export type EviToolResult = Readonly<{ content: string; isError?: true }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function failure(content: string): EviToolResult {
  return { content, isError: true };
}

/** Аргументы от модели проверяются строго: чужое поле или значение — ошибка инструмента с тем, что можно передать. */
function parseInput(name: string, input: unknown): Record<string, string> | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const tool = EVI_TOOLS.find((item) => item.name === name);
  if (!tool) return null;
  const properties: Readonly<Record<string, Readonly<{ type: string; enum?: readonly string[] }>>> = tool.input_schema.properties;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    const property = properties[key];
    if (!property) return null;
    if (value === null || value === undefined || value === "") continue;
    if (typeof value !== "string" || value.length > 100 || (property.enum && !property.enum.includes(value))) return null;
    out[key] = value;
  }
  return out;
}

export async function runEviTool(
  name: string,
  input: unknown,
  context: Readonly<{ client: SupabaseClient; organizationId: string; now?: number }>,
): Promise<EviToolResult> {
  const tool = EVI_TOOLS.find((item) => item.name === name);
  if (!tool) return failure(`Такого инструмента нет. Есть только: ${EVI_TOOLS.map((item) => item.name).join(", ")}.`);
  const args = parseInput(name, input);
  if (args === null) return failure(`Неверные аргументы. ${name} принимает только: ${Object.keys(tool.input_schema.properties).join(", ")}; значения — из описания.`);
  try {
    if (name === "university_details") {
      if (!UUID.test(args.universityId ?? "")) return failure("universityId — это id из search_universities.");
      const detail = await readEviUniversityDetails(context.client, args.universityId.toLowerCase(), {
        field: args.field as ProgramField | undefined,
        level: args.level as UniversityLevel | undefined,
        text: args.text,
      });
      return { content: JSON.stringify(detail) };
    }
    const catalog = await readEviUniversityCatalog(context.client, context.organizationId, context.now);
    return { content: JSON.stringify(searchEviUniversities(catalog, args as EviSearchInput)) };
  } catch {
    return failure("Каталог сейчас не читается. Скажи ученику, что посмотреть вузы сейчас не получилось, и предложи раздел «Университеты».");
  }
}
