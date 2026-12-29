/**
 * «Анкета» в «Обзоре» дела (30.12.2026): что видно на карточке. Чистая сборка из полей анкеты, ответов студента в
 * портале и того, что уже показано рядом; чтений и команд здесь нет.
 *
 * Правила: заполненное видно сразу; пустое - одной строкой на раздел; пустое обязательное и расхождения видны всегда;
 * одинаковое значение второй раз не показывается, разное - показывается оба раза.
 */
import { countryLabel, formatStudentApplicationAnswers } from "../student-application-presentation.ts";
import type { StudentApplicationDraft } from "../student-application-contract.ts";
import { studyCountryFromText } from "../study-countries.ts";
import {
  PROFILE_FIELDS, getProfileReadiness, normalizeDate, normalizePhone,
  type ProfileFieldKey, type ProfileFieldState, type ProfileGroup,
} from "../student-profile-fields.ts";

export type AnketaSourceField = Readonly<{
  key: ProfileFieldKey; value: string | null; state: ProfileFieldState;
  proposals: readonly Readonly<{ status: string }>[];
}>;

export type AnketaRow = Readonly<{
  key: ProfileFieldKey; label: string;
  /** Значение словами для экрана; null - поле пустое. */
  value: string | null;
  required: boolean; conflict: boolean; unconfirmed: boolean; proposal: boolean;
  /** Что студент ответил в портале, если это не то же самое. */
  portal: string | null;
}>;

/** Учебное заведение, родитель или контакт: несколько полей одной записью. */
export type AnketaEntry = Readonly<{ id: string; title: string | null; lines: readonly string[]; rows: readonly AnketaRow[] }>;

export type AnketaSection = Readonly<{
  group: ProfileGroup;
  rows: readonly AnketaRow[];
  entries: readonly AnketaEntry[];
  /** Пустые поля словами (без обязательных: они в `missingRequired`). */
  empty: readonly string[];
  missingRequired: readonly string[];
  /** Все заполненные значения раздела не проверены: это говорится один раз у заголовка, а не у каждой строки. */
  allUnconfirmed: boolean;
}>;

export type AnketaView = Readonly<{
  sections: readonly AnketaSection[];
  /** Ответы портала, для которых в анкете нет поля. */
  portalOnly: readonly Readonly<{ label: string; value: string }>[];
  confirmed: number; total: number; ready: boolean;
  missingRequired: number; conflicts: number; proposals: number;
}>;

/** Короткие подписи внутри раздела: его заголовок уже говорит, о чём и о ком поле. */
const SHORT: Partial<Record<ProfileFieldKey, string>> = {
  passport_expiry_date: "Паспорт действует до", permanent_address: "Адрес", student_email: "Почта", chinese_level_hsk: "Китайский, HSK",
  english_level: "Английский", current_study_status: "Сейчас учится", expected_graduation_year: "Год выпуска",
  extracurricular_achievements: "Достижения", desired_country_of_study: "Страна", desired_university: "Университет",
  field_major: "Специальность", program_level: "Программа", desired_start_date: "Начало", budget_per_year: "Бюджет на год",
  scholarship_interest: "Нужна стипендия", why_this_field: "Почему эта специальность", emergency_contact_name: "Кто", emergency_contact_relationship: "Кем приходится",
  emergency_contact_phone_email: "Телефон / почта", previous_visa_refusals: "Отказы в визе", visa_refusal_country: "Страна отказа",
  chronic_conditions_allergies: "Болезни, аллергии", conditions_details: "О здоровье", lead_source: "Узнали об EVO",
  father_first_name: "Имя", father_last_name: "Фамилия", father_employer: "Место работы", father_job_title: "Должность",
  father_mobile_phone: "Телефон", father_work_email: "Рабочая почта", father_personal_email: "Личная почта",
  mother_first_name: "Имя", mother_last_name: "Фамилия", mother_employer: "Место работы", mother_job_title: "Должность",
  mother_mobile_phone: "Телефон", mother_work_email: "Рабочая почта", mother_personal_email: "Личная почта",
};
const LABELS = new Map(PROFILE_FIELDS.map((field) => [field.key, SHORT[field.key] ?? field.label]));
export const anketaFieldLabel = (key: ProfileFieldKey): string => LABELS.get(key)!;

const DATES = new Set<ProfileFieldKey>(["date_of_birth", "passport_expiry_date", "desired_start_date"]);
const PHONES = new Set<ProfileFieldKey>(["mobile_phone", "father_mobile_phone", "mother_mobile_phone", "whatsapp_telegram"]);
const COUNTRIES = new Set<ProfileFieldKey>(["nationality", "country_of_residence", "desired_country_of_study", "visa_refusal_country"]);
const YES_NO = new Set<ProfileFieldKey>(["scholarship_interest", "previous_visa_refusals", "chronic_conditions_allergies"]);

const word = (value: string) => (/^[A-Z]{2}$/u.test(value) ? countryLabel(value) : value);

/** Кыргызстан пишут по-разному (и ICU отдаёт «Киргизия»): для сравнения это одна страна. */
const HOME = new Set(["kg", "киргизия", "кыргызстан", "кыргызская республика", "kyrgyzstan"]);
const countryCode = (value: string) => (HOME.has(value.toLowerCase()) ? "kg" : (studyCountryFromText(value) ?? value).toLowerCase());

/** Значение поля так, как его читает человек: дата «ДД.ММ.ГГГГ», страна словом, «Да»/«Нет». */
export function anketaDisplay(key: ProfileFieldKey, value: string): string {
  if (DATES.has(key)) {
    const iso = normalizeDate(value);
    if (iso) return iso.split("-").reverse().join(".");
  }
  if (COUNTRIES.has(key)) return word(value);
  if (YES_NO.has(key)) {
    const answer = value.trim().toLowerCase();
    if (answer === "yes") return "Да";
    if (answer === "no") return "Нет";
  }
  return value;
}

/** Одно и то же ли значение: без учёта регистра и пробелов, даты и телефоны - по цифрам, страны - по слову. */
export function anketaSame(key: ProfileFieldKey, left: string, right: string): boolean {
  const fold = (value: string) => {
    const text = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
    if (DATES.has(key)) return normalizeDate(text) ?? text.toLowerCase();
    if (PHONES.has(key)) return (normalizePhone(text) ?? text).replace(/^\+/u, "").toLowerCase();
    if (COUNTRIES.has(key)) return countryCode(text);
    return anketaDisplay(key, text).toLowerCase();
  };
  return fold(left) === fold(right);
}

type Portal = Readonly<{ questionnaire: StudentApplicationDraft; email: string }>;

/** Ответы портала, у которых есть своё поле анкеты. Имя и фамилия - два поля, сравниваются вместе. */
const PORTAL_FIELD: Readonly<Record<string, ProfileFieldKey>> = {
  "Телефон": "mobile_phone", "Страны обучения": "desired_country_of_study", "Начало обучения": "desired_start_date",
  "Направления": "field_major", "Ступени обучения": "program_level", "Гражданство": "nationality",
  "Английский": "english_level", "Обучение в год, USD": "budget_per_year",
};

function portalByField(portal: Portal | null, stored: ReadonlyMap<ProfileFieldKey, string | null>) {
  const byKey = new Map<ProfileFieldKey, string>();
  const only: { label: string; value: string }[] = [];
  if (!portal) return { byKey, only };
  const put = (key: ProfileFieldKey, value: string) => {
    const own = stored.get(key);
    if (!own || !anketaSame(key, own, value)) byKey.set(key, value);
  };
  for (const answer of formatStudentApplicationAnswers(portal.questionnaire)) {
    if (answer.label === "Имя и фамилия") {
      const full = [stored.get("student_first_name"), stored.get("student_last_name")].filter(Boolean).join(" ");
      if (!full || !anketaSame("student_first_name", full, answer.value)) byKey.set("student_first_name", answer.value);
    } else if (PORTAL_FIELD[answer.label]) put(PORTAL_FIELD[answer.label], answer.value);
    else only.push(answer);
  }
  put("student_email", portal.email);
  return { byKey, only };
}

const EDUCATION = [1, 2, 3] as const;
const EDUCATION_NAMES = ["Первое учебное заведение", "Второе учебное заведение", "Третье учебное заведение"];

type Entry = Readonly<{ id: string; keys: readonly ProfileFieldKey[]; title(rows: Map<ProfileFieldKey, AnketaRow>): string | null; lines(rows: Map<ProfileFieldKey, AnketaRow>): (string | null)[]; emptyName: string }>;

const value = (rows: Map<ProfileFieldKey, AnketaRow>, key: ProfileFieldKey) => rows.get(key)?.value ?? null;
const join = (parts: (string | null)[], separator = " · ") => parts.filter(Boolean).join(separator) || null;

function years(from: string | null, to: string | null): string | null {
  if (from && to) return `${from}–${to}`;
  return from ? `с ${from}` : to ? `по ${to}` : null;
}

function parent(who: "father" | "mother"): Entry {
  const key = (suffix: string) => `${who}_${suffix}` as ProfileFieldKey;
  return {
    id: who, emptyName: "",
    keys: ["first_name", "last_name", "mobile_phone", "job_title", "employer", "work_email", "personal_email"].map(key),
    title: (rows) => join([value(rows, key("first_name")), value(rows, key("last_name"))], " "),
    lines: (rows) => [
      join([value(rows, key("mobile_phone"))]),
      join([value(rows, key("job_title")), value(rows, key("employer"))], ", "),
      join([value(rows, key("work_email")), value(rows, key("personal_email"))]),
    ],
  };
}

const ENTRIES: Partial<Record<ProfileGroup, readonly Entry[]>> = {
  education: EDUCATION.map((n, index): Entry => {
    const key = (suffix: string) => `education_${n}_${suffix}` as ProfileFieldKey;
    return {
      id: `education-${n}`, emptyName: EDUCATION_NAMES[index],
      keys: ["school_name", "country_city", "year_from", "year_to", "degree_certificate"].map(key),
      title: (rows) => value(rows, key("school_name")),
      lines: (rows) => [join([value(rows, key("country_city")), years(value(rows, key("year_from")), value(rows, key("year_to"))), value(rows, key("degree_certificate"))])],
    };
  }),
  father: [parent("father")],
  mother: [parent("mother")],
};

const GROUP_ORDER: readonly ProfileGroup[] = ["personal", "education", "study_goal", "father", "mother", "emergency"];

/**
 * `shownBeside` - что уже стоит в «Сведениях» справа (телефон и почта): то же значение без расхождения и предложения
 * здесь не повторяется.
 */
export function buildAnketaView(
  fields: readonly AnketaSourceField[],
  portal: Portal | null,
  shownBeside: Readonly<Partial<Record<ProfileFieldKey, string | null>>> = {},
): AnketaView {
  const stored = new Map(fields.map((field) => [field.key, field.value]));
  const state = new Map(fields.map((field) => [field.key, field]));
  const answers = portalByField(portal, stored);
  const readiness = getProfileReadiness({ fields });
  const conflictKeys = new Set(readiness.conflicts.map((issue) => issue.key));

  const row = (definition: (typeof PROFILE_FIELDS)[number]): AnketaRow => {
    const field = state.get(definition.key);
    const raw = field?.value ?? null;
    return {
      key: definition.key, label: anketaFieldLabel(definition.key), required: definition.required,
      value: raw === null ? null : anketaDisplay(definition.key, raw),
      conflict: conflictKeys.has(definition.key),
      unconfirmed: raw !== null && field?.state !== "confirmed" && field?.state !== "conflict",
      proposal: field?.proposals.some((proposal) => proposal.status === "pending") ?? false,
      portal: answers.byKey.get(definition.key) ?? null,
    };
  };
  const beside = (item: AnketaRow) => {
    const other = shownBeside[item.key];
    return Boolean(other && item.value && !item.conflict && !item.proposal && !item.portal && anketaSame(item.key, stored.get(item.key)!, other));
  };
  const shown = (item: AnketaRow) => item.value !== null || item.conflict || item.proposal || item.portal !== null;

  const sections = GROUP_ORDER.map((group): AnketaSection => {
    const all = PROFILE_FIELDS.filter((definition) => definition.group === group).map(row);
    const byKey = new Map(all.map((item) => [item.key, item]));
    const entries: AnketaEntry[] = [];
    const used = new Set<ProfileFieldKey>();
    const empty: string[] = [];
    for (const entry of ENTRIES[group] ?? []) {
      const own = entry.keys.map((key) => byKey.get(key)!);
      own.forEach((item) => used.add(item.key));
      if (!own.some(shown)) {
        // У родителей запись без имени раздела: пустые поля называются сами.
        if (entry.emptyName) empty.push(entry.emptyName);
        else empty.push(...own.filter((item) => !item.required).map((item) => item.label));
        continue;
      }
      entries.push({ id: entry.id, title: entry.title(byKey), lines: entry.lines(byKey).filter((line): line is string => line !== null), rows: own.filter(shown) });
      const missing = own.filter((item) => !shown(item)).map((item) => item.label.replace(/ [123]$/u, "").toLowerCase());
      if (missing.length > 0 && entry.emptyName) empty.push(`${entry.emptyName.toLowerCase()}: ${missing.join(", ")}`);
      else empty.push(...own.filter((item) => !shown(item)).map((item) => item.label));
    }
    const plain = all.filter((item) => !used.has(item.key));
    empty.push(...plain.filter((item) => !shown(item) && !item.required).map((item) => item.label));
    const filled = all.filter((item) => item.value !== null);
    return {
      group, entries,
      rows: plain.filter((item) => shown(item) && !beside(item)),
      empty,
      missingRequired: all.filter((item) => item.required && !shown(item)).map((item) => item.label),
      allUnconfirmed: filled.length > 0 && filled.every((item) => item.unconfirmed),
    };
  });

  return {
    sections,
    portalOnly: answers.only,
    confirmed: fields.filter((field) => field.state === "confirmed").length,
    total: PROFILE_FIELDS.length,
    ready: readiness.ready,
    missingRequired: readiness.missingRequired.length,
    conflicts: readiness.conflicts.length,
    proposals: fields.filter((field) => field.proposals.some((proposal) => proposal.status === "pending")).length,
  };
}
