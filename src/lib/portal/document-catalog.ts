import importReviewGroup from "../import-review-group.json" with { type: "json" };
import type { Locale } from "../i18n-data.ts";
import { studyCountryDirection } from "../study-countries.ts";

/**
 * Один источник правды для документов дела (задача владельца 07.12.2026: «почему тут не выборы?»): виды документов с
 * постоянными кодами, группы с кодами и списки по странам. Отсюда берут ИИ-сортировка (`DOCUMENT_KINDS`,
 * document-classification.ts), справка «Пример» (document-guides.ts), подсказки кабинета и приложения и форма «Новый
 * документ» сотрудника. База держит те же коды в platform_private.document_kinds, document_groups, document_kind_aliases
 * и в списке по умолчанию platform_private.default_document_checklist (миграция 406); проверка в конце цепочки миграций
 * (scripts/checks/check-document-catalog-sql.mjs) сверяет базу с этим файлом.
 *
 * Код — машинный ключ и не меняется; название, подсказка и порядок — оформление. Чего здесь нет, того нет: у стран без
 * списка (ОАЭ, Турция, Европа кроме Италии, Чехии и Польши) форма предлагает все виды. KY ждёт вычитки носителем языка.
 * Файл клиент-безопасный: без server-only и без Supabase, приложение берёт его как `@web/lib/portal/document-catalog`.
 */

type Text = Readonly<{ ru: string; ky: string }>;

/**
 * Группы по этапам (решение владельца 07.12.2026: «это норм варианты?» — прежние 7 групп смешивали важность, условия и
 * служебное). Условие пункта («если вам нет 18 лет», «для бакалавриата») остаётся в его названии, а не в группе. Прежние
 * коды (required, bachelor, if_studying, under_18, if_available, additional, student_documents) удалены миграцией 409 после
 * переноса пунктов: чтение их терпит (неизвестный код — null), запись их не принимает.
 */
export const DOCUMENT_GROUPS = Object.freeze([
  /** Нужны на каждом этапе. */
  { code: "core", label: "Основные документы", selectable: true },
  { code: "admission", label: "Для поступления", selectable: true },
  { code: "visa", label: "Для визы", selectable: true },
  /** Нострификация, вид на жительство. */
  { code: "after_arrival", label: "После приезда", selectable: true },
  /** Договор и чек EVO, договор и чек вуза. */
  { code: "contracts_payments", label: "Договоры и оплата", selectable: true },
  /** «Другое…» со своим названием. */
  { code: "other", label: "Другое", selectable: true },
  /** Группа разбора импорта (миграция 400): ставит только импорт, сотрудник её не выбирает. */
  { code: "import_unsorted", label: importReviewGroup.label, selectable: false },
] as const);
export type DocumentGroupCode = (typeof DOCUMENT_GROUPS)[number]["code"];

type KindEntry = Readonly<{
  code: string;
  label: string;
  group: DocumentGroupCode;
  /** Точные прежние названия того же документа (RU, KY, EN). По ним перенос старых пунктов ставит код (406). */
  aliases: readonly string[];
  hint?: Text;
}>;

/** Порядок — порядок «остальных видов» в форме сотрудника. */
export const DOCUMENT_KIND_CATALOG = Object.freeze([
  {
    code: "passport", label: "Загранпаспорт", group: "core", aliases: ["Паспорт", "Passport"],
    hint: {
      ru: "Разворот с фото и данными: все углы и буквы видны, без бликов.",
      ky: "Сүрөтү жана маалыматы бар бет: бардык бурчтары жана тамгалары көрүнүп турсун.",
    },
  },
  {
    code: "photo", label: "Фото", group: "core", aliases: ["Сүрөт", "Photo"],
    hint: { ru: "Цветное фото на светлом фоне, как на документы.", ky: "Ачык фондогу түстүү сүрөт, документтерге тартылгандай." },
  },
  {
    code: "attestat", label: "Аттестат или диплом", group: "core",
    aliases: ["Аттестат / диплом", "Аттестат", "Диплом", "Certificate / diploma", "Diploma", "School certificate"],
    hint: {
      ru: "Все страницы с оценками. Если ещё учитесь — текущие оценки.",
      ky: "Баалары бар бардык барактар. Азыр окуп жатсаңыз — учурдагы баалар.",
    },
  },
  {
    code: "transcript", label: "Транскрипт / приложение к аттестату", group: "core",
    aliases: ["Транскрипт", "Transcript", "Academic transcript"],
  },
  {
    code: "language_certificate", label: "Сертификат по языку", group: "admission",
    aliases: ["Сертификат о знании языка", "Тил билүү сертификаты", "Language certificate"],
    hint: { ru: "Скан результата языкового теста.", ky: "Тил тестинин жыйынтыгынын сканы." },
  },
  { code: "csca_result", label: "Результаты CSCA", group: "admission", aliases: [] },
  {
    code: "police_certificate", label: "Справка о несудимости", group: "admission",
    aliases: ["Соттолбогондугу тууралуу справка", "Police certificate", "Police clearance certificate"],
    hint: { ru: "Свежая справка. Какой срок нужен, подскажет куратор.", ky: "Жаңы маалымкат. Канча мөөнөт керек экенин куратор айтып берет." },
  },
  {
    code: "medical", label: "Медицинская справка", group: "admission", aliases: ["Медициналык справка", "Medical certificate"],
    hint: { ru: "Бланк и где пройти осмотр, подскажет куратор.", ky: "Бланкты жана кайда текшерүүдөн өтүүнү куратор айтып берет." },
  },
  {
    code: "bank_statement", label: "Справка из банка", group: "admission",
    aliases: ["Банковская выписка", "Банк көчүрмөсү", "Bank statement"],
    hint: {
      ru: "Выписка об остатке на счёте. Нужную сумму подскажет куратор.",
      ky: "Эсептеги калдык тууралуу көчүрмө. Керектүү сумманы куратор айтып берет.",
    },
  },
  {
    code: "motivation_letter", label: "Мотивационное письмо", group: "admission", aliases: ["Мотивациялык кат", "Motivation letter"],
    hint: { ru: "Почему вы выбрали эту страну, вуз и программу.", ky: "Бул өлкөнү, окуу жайды жана программаны эмне үчүн тандадыңыз." },
  },
  {
    code: "recommendation_letter", label: "Рекомендательные письма", group: "admission",
    aliases: ["Рекомендательное письмо", "Сунуштама кат", "Recommendation letter"],
    hint: { ru: "От учителей или преподавателей, с подписью и контактами.", ky: "Мугалимдерден же окутуучулардан, колу жана байланышы менен." },
  },
  { code: "parents_documents", label: "Паспорта и данные родителей", group: "core", aliases: [] },
  {
    code: "study_certificate", label: "Справка с места учёбы", group: "admission", aliases: [],
    hint: { ru: "Из школы или вуза, где вы учитесь сейчас, с печатью.", ky: "Азыр окуган мектептен же жогорку окуу жайдан, мөөрү менен." },
  },
  { code: "parental_consent", label: "Нотариальное согласие родителей на выезд", group: "admission", aliases: [] },
  {
    code: "birth_certificate", label: "Свидетельство о рождении", group: "core",
    aliases: ["Туулгандыгы тууралуу күбөлүк", "Birth certificate"],
  },
  {
    code: "application_form", label: "Анкета / заявление", group: "admission",
    aliases: ["Анкета", "Заявление", "Анкета / арыз", "Арыз", "Application form"],
  },
  { code: "id_card", label: "ID-карта", group: "core", aliases: [] },
  {
    code: "payment_receipt", label: "Чек об оплате", group: "contracts_payments",
    aliases: ["Чек", "Төлөм чеги", "Чек (төлөм)", "Payment receipt", "Receipt"],
  },
  { code: "contract", label: "Договор", group: "contracts_payments", aliases: ["Келишим", "Contract", "Agreement"] },
  // Виды списков Европы (408, задача владельца 07.12.2026). Договор и чек вуза — не договор и не чек EVO: те уходят в «Деньги».
  { code: "cv", label: "CV (резюме)", group: "admission", aliases: ["CV", "Резюме"] },
  { code: "certified_translation", label: "Нотариальный перевод документов", group: "admission", aliases: [] },
  { code: "university_contract", label: "Договор с университетом", group: "contracts_payments", aliases: [] },
  { code: "university_payment_receipt", label: "Чек об оплате вузу", group: "contracts_payments", aliases: [] },
  // Вступительный тест Италии (451, просьба руководителя 17.12.2026), как CSCA у Китая.
  { code: "cent_result", label: "Результаты CEnT", group: "admission", aliases: ["CEnT", "CEnT-S"] },
] as const satisfies readonly KindEntry[]);
export type DocumentKindCode = (typeof DOCUMENT_KIND_CATALOG)[number]["code"];
export type DocumentKind = Readonly<{
  code: DocumentKindCode;
  label: string;
  group: DocumentGroupCode;
  aliases: readonly string[];
  hint?: Text;
}>;

export type CountryChecklistItem = Readonly<{ kind: DocumentKindCode; group: DocumentGroupCode; label: string }>;

/** Ключ списка: направление (Китай, Малайзия) или страна Европы со своим списком. */
export const DOCUMENT_CHECKLIST_KEYS = Object.freeze(["CN", "MY", "IT", "CZ", "PL"] as const);
export type DocumentChecklistKey = (typeof DOCUMENT_CHECKLIST_KEYS)[number];

/**
 * Списки по умолчанию — ровно как в базе (338, Китай по руководству куратора — 371, Европа — 408, группы по этапам — 409, CEnT Италии — 451,
 * два рекомендательных письма во всех списках — 454, аттестат, диплом и транскрипт отдельно во всех списках — 455, Чехия по путеводителю студента — 502 и 503):
 * порядок, названия пунктов (с условием после запятой) и группы. Группу пункта задаёт список страны по источнику; она
 * может отличаться от группы вида: справка из банка, согласие родителей и справка о несудимости у Китая — «Для поступления», у Чехии — «Для визы». Название пункта входит в id пункта (338), поэтому меняется только миграцией.
 * Европа — только поступление, без визовых пакетов (как и Китай); у Чехии с 29.12.2026 есть и документы для визы
 * (решение владельца, чек-лист «Путеводителя студента. Чехия»). Источники Европы (данные владельца): Италия —
 * src/content/ai-agents/curator-eu/rules.md, «3. Документы», «Базовый пакет» (апостиль — отметка на аттестате, не пункт);
 * Чехия — факт docs.cz.application_package, Польша — факт docs.pl.application_package (миграция 402).
 */
export const COUNTRY_DOCUMENT_CHECKLISTS: Readonly<Record<DocumentChecklistKey, readonly CountryChecklistItem[]>> = Object.freeze({
  CN: Object.freeze<CountryChecklistItem[]>([
    { kind: "passport", group: "core", label: "Загранпаспорт" },
    { kind: "photo", group: "core", label: "Фото" },
    { kind: "attestat", group: "core", label: "Аттестат" },
    { kind: "attestat", group: "core", label: "Диплом" },
    { kind: "transcript", group: "core", label: "Транскрипт" },
    { kind: "language_certificate", group: "admission", label: "Сертификат по языку (HSK, IELTS или TOEFL)" },
    { kind: "csca_result", group: "admission", label: "Результаты CSCA, для бакалавриата" },
    { kind: "police_certificate", group: "admission", label: "Справка о несудимости" },
    { kind: "medical", group: "admission", label: "Медицинская справка" },
    { kind: "bank_statement", group: "admission", label: "Справка из банка" },
    { kind: "motivation_letter", group: "admission", label: "Мотивационное письмо" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 1" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 2" },
    { kind: "parents_documents", group: "core", label: "Паспорта и данные родителей" },
    { kind: "study_certificate", group: "admission", label: "Справка с места учёбы, если сейчас учитесь" },
    { kind: "parental_consent", group: "admission", label: "Нотариальное согласие родителей на выезд, если вам нет 18 лет" },
    { kind: "birth_certificate", group: "core", label: "Свидетельство о рождении, если вам нет 18 лет" },
  ]),
  MY: Object.freeze<CountryChecklistItem[]>([
    { kind: "passport", group: "core", label: "Загранпаспорт" },
    { kind: "photo", group: "core", label: "Фото" },
    { kind: "attestat", group: "core", label: "Аттестат" },
    { kind: "attestat", group: "core", label: "Диплом" },
    { kind: "transcript", group: "core", label: "Транскрипт и справка с места учёбы" },
    { kind: "language_certificate", group: "admission", label: "Сертификат по языку (IELTS, TOEFL)" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 1" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 2" },
  ]),
  IT: Object.freeze<CountryChecklistItem[]>([
    { kind: "passport", group: "core", label: "Загранпаспорт" },
    { kind: "attestat", group: "core", label: "Аттестат" },
    { kind: "attestat", group: "core", label: "Диплом" },
    { kind: "transcript", group: "core", label: "Транскрипт и справка с места учёбы" },
    { kind: "certified_translation", group: "admission", label: "Нотариальный перевод на итальянский" },
    { kind: "language_certificate", group: "admission", label: "Сертификат IELTS или TOEFL" },
    { kind: "motivation_letter", group: "admission", label: "Мотивационное письмо" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 1" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 2" },
    { kind: "cv", group: "admission", label: "CV в формате Europass" },
    { kind: "birth_certificate", group: "core", label: "Свидетельство о рождении" },
    { kind: "photo", group: "core", label: "Фото" },
    { kind: "cent_result", group: "admission", label: "Результаты вступительного теста CEnT" },
  ]),
  CZ: Object.freeze<CountryChecklistItem[]>([
    { kind: "passport", group: "core", label: "Загранпаспорт" },
    { kind: "attestat", group: "core", label: "Аттестат" },
    { kind: "attestat", group: "core", label: "Диплом" },
    { kind: "transcript", group: "core", label: "Приложение с оценками (транскрипт)" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 1" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 2" },
    { kind: "application_form", group: "admission", label: "Анкета языковой школы" },
    { kind: "university_payment_receipt", group: "contracts_payments", label: "Чек об оплате депозита за учёбу" },
    { kind: "bank_statement", group: "visa", label: "Справка из банка" },
    { kind: "parental_consent", group: "visa", label: "Нотариальное согласие родителей на выезд, если вам нет 18 лет" },
    { kind: "photo", group: "core", label: "Фото" },
    { kind: "birth_certificate", group: "core", label: "Свидетельство о рождении" },
    { kind: "language_certificate", group: "admission", label: "Сертификат по языку (чешский или английский), если есть" },
    { kind: "study_certificate", group: "admission", label: "Справка с места учёбы, если сейчас учитесь" },
    { kind: "police_certificate", group: "visa", label: "Справка о несудимости" },
  ]),
  PL: Object.freeze<CountryChecklistItem[]>([
    { kind: "passport", group: "core", label: "Загранпаспорт" },
    { kind: "attestat", group: "core", label: "Аттестат с переводом на английский и заверением" },
    { kind: "attestat", group: "core", label: "Диплом с переводом на английский и заверением" },
    { kind: "language_certificate", group: "admission", label: "Сертификат TOEFL или IELTS" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 1" },
    { kind: "recommendation_letter", group: "admission", label: "Рекомендательное письмо 2" },
    { kind: "university_contract", group: "contracts_payments", label: "Договор с университетом" },
    { kind: "university_payment_receipt", group: "contracts_payments", label: "Чек об оплате контракта и application fee" },
  ]),
});

/**
 * Прежние названия пунктов списков 338 и 371, которых в нынешних списках уже нет, но которые стоят в старых делах.
 * Это тоже точные синонимы для переноса (406).
 */
const RETIRED_CHECKLIST_LABELS: readonly Readonly<{ label: string; kind: DocumentKindCode }>[] = Object.freeze([
  { label: "Справка с места учёбы", kind: "study_certificate" },
  { label: "Сертификат по языку (IELTS, TOEFL), если есть", kind: "language_certificate" },
  // До 455 аттестат, диплом и транскрипт были одним пунктом (Китай и Малайзия, Италия, Польша; чешское название — вид).
  { label: "Аттестат или транскрипт", kind: "attestat" },
  { label: "Аттестат или диплом с приложением или транскриптом", kind: "attestat" },
  { label: "Аттестат или диплом с переводом на английский и заверением", kind: "attestat" },
]);

const KINDS: readonly DocumentKind[] = DOCUMENT_KIND_CATALOG;
const KIND_BY_CODE: ReadonlyMap<string, DocumentKind> = new Map(KINDS.map((kind) => [kind.code, kind]));
const GROUP_BY_CODE: ReadonlyMap<string, (typeof DOCUMENT_GROUPS)[number]> = new Map(DOCUMENT_GROUPS.map((group) => [group.code, group]));

export function isDocumentKindCode(value: unknown): value is DocumentKindCode {
  return typeof value === "string" && KIND_BY_CODE.has(value);
}
export function isDocumentGroupCode(value: unknown): value is DocumentGroupCode {
  return typeof value === "string" && GROUP_BY_CODE.has(value);
}
export function documentKind(code: DocumentKindCode): DocumentKind {
  return KIND_BY_CODE.get(code) as DocumentKind;
}
export function documentGroupLabel(code: DocumentGroupCode): string {
  return (GROUP_BY_CODE.get(code) as (typeof DOCUMENT_GROUPS)[number]).label;
}

/**
 * Точное название пункта -> код вида: название вида, его синонимы, названия пунктов списков стран и прежних списков.
 * Сравнение точное (без пробелов по краям), без догадок: «Паспорт отца» или имя файла кода не получают. Тот же набор
 * лежит в platform_private.document_kind_aliases.
 */
export const DOCUMENT_KIND_LABELS: ReadonlyMap<string, DocumentKindCode> = (() => {
  const map = new Map<string, DocumentKindCode>();
  const add = (label: string, kind: DocumentKindCode) => {
    const previous = map.get(label);
    if (previous && previous !== kind) throw new Error(`document-catalog: «${label}» names two kinds`);
    map.set(label, kind);
  };
  for (const kind of KINDS) {
    add(kind.label, kind.code);
    for (const alias of kind.aliases) add(alias, kind.code);
  }
  for (const list of Object.values(COUNTRY_DOCUMENT_CHECKLISTS)) for (const item of list) add(item.label, item.kind);
  for (const item of RETIRED_CHECKLIST_LABELS) add(item.label, item.kind);
  return map;
})();

export function documentKindForLabel(label: string): DocumentKindCode | null {
  return DOCUMENT_KIND_LABELS.get(label.trim()) ?? null;
}

/** Точное название группы -> код (для переноса старых пунктов, 406). */
export function documentGroupForLabel(label: string): DocumentGroupCode | null {
  const trimmed = label.trim();
  return DOCUMENT_GROUPS.find((group) => group.label === trimmed)?.code ?? null;
}

/**
 * Код вида пункта: известный ключ важнее названия; пункт без кода узнаётся только по точному названию. В кабинете ключ
 * приходит в `requirement_key` (406 отдаёт туда код вида пункта, если у пункта нет шаблона).
 */
export function documentKindOf(input: Readonly<{ requirementKey: string | null; label: string }>): DocumentKindCode | null {
  return isDocumentKindCode(input.requirementKey) ? input.requirementKey : documentKindForLabel(input.label);
}

/**
 * Подсказка «что именно загрузить» (08.11.2026: подсказка по образцу Акылмана). Только общие правила без сроков и сумм:
 * точные требования вуза и посольства называет куратор. Своя инструкция пункта важнее и показывается вместо подсказки.
 */
export function documentKindHint(input: Readonly<{ requirementKey: string | null; label: string }>, locale: Locale): string | null {
  const code = documentKindOf(input);
  const hint = code ? documentKind(code).hint : undefined;
  if (!hint) return null;
  return locale === "ky" ? hint.ky : hint.ru;
}

function isDocumentChecklistKey(value: string): value is DocumentChecklistKey {
  return (DOCUMENT_CHECKLIST_KEYS as readonly string[]).includes(value);
}

/**
 * Ключ списка дела — то же правило, что в seed_default_document_checklist (408): Китай и Малайзия — по направлению, Европа —
 * по целевой стране (у Италии, Чехии и Польши свой список). Остальным — null.
 */
export function documentChecklistKey(direction: string | null | undefined, targetCountry: string | null | undefined): DocumentChecklistKey | null {
  const code = direction?.trim().toUpperCase();
  if (code === "CN" || code === "MY") return code;
  const country = targetCountry?.trim().toUpperCase() ?? "";
  return code === "EUROPE" && (country === "IT" || country === "CZ" || country === "PL") ? country : null;
}

/**
 * Ключ списка по полям дела: пока направления сопровождения нет, seed_default_document_checklist берёт направление
 * целевой страны по её коду (338), поэтому и экран заранее обещает тот же список.
 */
export function caseDocumentChecklistKey(direction: string | null | undefined, targetCountry: string | null | undefined): DocumentChecklistKey | null {
  return documentChecklistKey(direction ?? studyCountryDirection(targetCountry?.trim().toUpperCase()), targetCountry);
}

/** Список по ключу (`documentChecklistKey`); без списка — пусто. */
export function countryDocumentChecklist(key: string | null | undefined): readonly CountryChecklistItem[] {
  const code = key?.trim().toUpperCase() ?? "";
  return isDocumentChecklistKey(code) ? COUNTRY_DOCUMENT_CHECKLISTS[code] : [];
}
