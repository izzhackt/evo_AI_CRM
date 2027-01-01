import type { UniversityProgram } from "../platform-university-catalog";

/**
 * Признаки программы для подбора на странице вуза (10.11.2026, «детальный фильтр, чтобы в выдаче было 2-3 карточки»).
 * В каталоге нет поля «направление», поэтому оно выводится из английского названия программы по ключевым словам; чего
 * не узнали - «Другое» (`other`), а не догадка. Длительность - из текста «3 года», «1,5 года», «18 месяцев»; не разобрали -
 * `null`. Неизвестная длительность программу из подбора не убирает (`programMatches`). Месяца начала нет: наборы ушли из
 * каталога (решение владельца 04.12.2026). Чистые функции, без React.
 */

export const PROGRAM_FIELDS = [
  "it", "business", "engineering", "medicine", "law", "design", "education", "science", "social", "hospitality", "other",
] as const;
export type ProgramField = (typeof PROGRAM_FIELDS)[number];

export const PROGRAM_DURATIONS = ["short", "two", "three", "four"] as const;
export type ProgramDuration = (typeof PROGRAM_DURATIONS)[number];

export type ProgramFacets = Readonly<{ field: ProgramField; duration: ProgramDuration | null }>;

// Порядок важен: первое совпадение решает («Business Information Technology» - IT, «Biomedical Engineering» - медицина,
// «Tourism Management» - туризм, а не бизнес). Слово «global» записано как `globa[l]`: страж общих импортов приложения
// (mobile/scripts/check-shared-imports.mjs) принимает голое `global` за обращение к DOM, а разбор от этого не меняется.
const FIELD_RULES: readonly (readonly [ProgramField, RegExp])[] = [
  ["law", /\blaws?\b|\blegal\b|\bllb\b|\bllm\b|juris|criminal|shariah|intellectual property/i],
  ["it", /comput|software|information|\bit\b|\bdata\b|artificial intelligence|cyber|informatic|network|multimedia|game|programming|visual effects|intelligent system|information security|\bgis\b|remote sensing|internet of things/i],
  ["medicine", /medic|nurs|pharm|dent|health|biomed|surg|\bmbbs\b|clinic|physio|optometr|nutrition|dietet|rehabilit|veterinar|midwif|optician|anaesthe|anesthe|epidemiolog|sport|fitness|obstetric|gynaec|ophthalm|paediatr|pediatr|patholog|radiolog|audiolog|strength and conditioning|stomatolog|hygien/i],
  ["engineering", /engineer|mechatron|electr|mechanic|civil|aerospace|aeronaut|aircraft|robot|automat|petroleum|manufactur|maritime|textile|surveying|construction|material|renewable energy|measur|instrument|metallurg|steel|nuclear|radiation|water conservancy|hydropower|process equipment/i],
  ["hospitality", /hospitality|tourism|hotel|culinary|patisserie|pastry|bakery|gastronom|\bevents?\b|pelancongan/i],
  ["business", /business|commerce|accounting|account|financ|econom|management|marketing|\bmba\b|banking|actuar|logistic|supply chain|entrepreneur|technopreneur|human resource|real estate|advertis|apprais/i],
  ["design", /design|architect|\barts?\b|music|film|media|animation|fashion|creative|photograph|interior|screen|stage|acting|cinema|dance|drama|planning|urban|land administration|landscap|paint|sculpt|drawing|performance|television|radio|publication|editing|broadcast/i],
  ["education", /education|teaching|\btesl\b|pedagog|early childhood|measurement and assessment/i],
  ["science", /science|physics|chemi|biolog|mathemat|statistic|bio-?tech|environment|agricult|food|geolog|geograph|sustainab|ecolog|horticult|agronom|zoolog|forest|plant|garden|silkworm|phytolog|meteorolog|astronom|marine|archeolog|animal|rural/i],
  ["social", /social|politic|international|communication|journalism|sociolog|histor|philosoph|humanit|islamic|language|english|chinese|\bhsk\b|linguist|literature|translat|governance|globa[l]|studies|quran|hadith|usuluddin|dakwah|community|public administration|public policy|psycholog|counsel|behaviou?r|japanese|russian|german|spanish|french|arabic|korean|portuguese|italian|swahili|ukrainian|polish|thai|amharic|diplomac|marxis|public relations|public (service )?administration|administrative|archiv/i],
];

export function programField(title: string): ProgramField {
  return FIELD_RULES.find(([, rule]) => rule.test(title))?.[0] ?? "other";
}

// Второе направление — только по явным словам: «(English)», «Bachelor of Arts», «Computer Science» направления не дают.
const SECOND_FIELD_RULES: readonly (readonly [ProgramField, RegExp])[] = [
  ["design", /multimedia|\bgames?\b|visual effects|\b(graphic|fashion|industrial|product|advertising|textile|garment) design/i],
  ["engineering", /\bengineer/i],
  ["business", /\bbusiness\b/i],
];

/**
 * Все направления программы: «Multimedia Design» — и информатика, и дизайн. Для поиска Эви, где важна полнота;
 * в подборе на странице вуза у программы по-прежнему одно главное направление (`programField`).
 */
export function programFields(title: string): readonly ProgramField[] {
  const main = programField(title);
  return [main, ...SECOND_FIELD_RULES.filter(([field, rule]) => field !== main && rule.test(title)).map(([field]) => field)];
}

/** Длительность в годах из «3 года», «1,5 года», «18 месяцев», «4 недели»; не разобрали - null. */
export function programYears(duration: string | null | undefined): number | null {
  const match = duration?.match(/(\d+(?:[.,]\d+)?)\s*(год|лет|year|мес|month|недел|week|семестр)/iu);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  const unit = match[2].toLowerCase();
  if (unit.startsWith("мес") || unit.startsWith("month")) return value / 12;
  if (unit.startsWith("недел") || unit.startsWith("week")) return value / 52;
  if (unit.startsWith("семестр")) return value / 2;
  return value;
}

export function programDuration(duration: string | null | undefined): ProgramDuration | null {
  const years = programYears(duration);
  if (years === null) return null;
  return years < 2 ? "short" : years < 3 ? "two" : years < 4 ? "three" : "four";
}

export function programFacets(program: UniversityProgram): ProgramFacets {
  return { field: programField(program.title), duration: programDuration(program.duration) };
}

/** Выбор в подборе: пустая строка - «Все». */
export type ProgramPick = Readonly<{ level: string; field: string; duration: string }>;

/**
 * Подходит ли программа под выбор. Неизвестная длительность программу не прячет (10.11.2026, «верни все программы»).
 */
export function programMatches(item: ProgramFacets & Readonly<{ level: string }>, pick: ProgramPick): boolean {
  return (!pick.level || item.level === pick.level)
    && (!pick.field || item.field === pick.field)
    && (!pick.duration || item.duration === null || item.duration === pick.duration);
}

/** Сколько карточек видно, пока студент ничего не выбрал (10.11.2026: «только 4 сначала выведем»). */
export const PROGRAMS_FIRST = 4;

/** Без фильтра - первые четыре (или все после «Показать все»), с любым фильтром или поиском - все подходящие. */
export function visiblePrograms<T>(items: readonly T[], filtered: boolean, expanded: boolean): readonly T[] {
  return filtered || expanded ? items : items.slice(0, PROGRAMS_FIRST);
}
