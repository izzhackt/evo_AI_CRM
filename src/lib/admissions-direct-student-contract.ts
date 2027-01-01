/**
 * «Добавить студента» без отдела продаж (миграция 281, решения владельца
 * 16.10.2026): общий для формы и сервера контракт. Без серверных импортов:
 * его читает клиентская панель, server action и unit-тест.
 *
 * Форма собирает черновик (`AdmissionsDirectDraft`), `buildAdmissionsDirectPayload`
 * проверяет его так же, как сервер, и возвращает либо полезную нагрузку RPC
 * `create_admissions_student_case_v1`, либо ошибки по полям. Server action
 * повторно проверяет полученное `parseAdmissionsDirectPayload`: браузеру не
 * доверяем, решает всё равно база.
 */
import { admissionsPipelineDirectionOfCountry, entryStage, isStageOnBoard } from "./admissions-pipeline-steps.ts";
import { ADMISSIONS_PIPELINE_STAGES, type AdmissionsPipelineStage } from "./platform-admissions-pipeline-contract.ts";
import { moneyInputProblem, moneyInputWords } from "./money-input.ts";
import { formatFullPhone } from "./phone-display.ts";
import { bishkekDay } from "./platform-organization-time.ts";
import { isStudentAge, STUDENT_AGE } from "./student-age.ts";
import {
  PLATFORM_APPLICATION_COUNTRIES,
  PLATFORM_APPLICATION_DEGREES,
  type PlatformApplicationCountry,
} from "./platform-application-contract.ts";
import { degree as degreeLabel } from "./v3/wording.ts";
import { MONEY_CURRENCIES, type MoneyCurrency } from "./money-currencies.ts";

/** Валюты договора и оплат: домен «Условий продажи» (181/184). */
export const ADMISSIONS_DIRECT_CURRENCIES = MONEY_CURRENCIES;
export type AdmissionsDirectCurrency = MoneyCurrency;

/** Китай: стоимость по умолчанию 1 500 USD (решение владельца 16.10.2026). Подстановка, не правило сервера. */
export const CHINA_DEFAULT_COST = Object.freeze({ amount: "1500", currency: "USD" as AdmissionsDirectCurrency });

export const ADMISSIONS_DIRECT_PARENT_RELATIONS = Object.freeze({ mother: "Мама", father: "Папа" });
export type AdmissionsDirectParentRelation = keyof typeof ADMISSIONS_DIRECT_PARENT_RELATIONS;

/** Ступень пишется словом продукта (`wording.ts`), как в делах из анкеты (180). */
export const ADMISSIONS_DIRECT_DEGREES: readonly string[] = Object.freeze(
  PLATFORM_APPLICATION_DEGREES.map((key) => degreeLabel(key)).filter((label): label is string => label !== null),
);

/**
 * Пустой пункт трёх необязательных списков. Поля остаются пустыми в нагрузке:
 * в базу уходит отсутствие ключа, а не эта подпись.
 */
export const ADMISSIONS_DIRECT_UNSPECIFIED = "— не указано —";

/**
 * «Где учится сейчас». Анкета студента спрашивает другое (`educationLevel`:
 * secondary…phd, слова в `APPLICATION_LABELS`) — это ступень, а не класс.
 * «Окончил школу» и «Магистратура» совпадают с её словами; остальное — список
 * сотрудника. В карточку пишется само слово (`current_study_status`, до 100).
 */
export const ADMISSIONS_DIRECT_EDUCATION_CURRENT = Object.freeze([
  "9 класс",
  "10 класс",
  "11 класс",
  "Колледж",
  "1 курс бакалавриата",
  "2 курс бакалавриата",
  "3 курс бакалавриата",
  "4 курс бакалавриата",
  "Окончил школу",
  "Окончил бакалавриат",
  "Магистратура",
  "Работает",
] as const);

/**
 * Английский одной строкой. Анкета хранит самооценку (beginner…fluent) или
 * балл экзамена объектом, а поле карточки `english_level` — текст до 60.
 * Здесь список сотрудника: «нет», CEFR и IELTS с шагом 0.5, как в анкете.
 */
export const ADMISSIONS_DIRECT_ENGLISH = Object.freeze([
  "Нет",
  "A1",
  "A2",
  "B1",
  "B2",
  "C1",
  "C2",
  "IELTS 5.0",
  "IELTS 5.5",
  "IELTS 6.0",
  "IELTS 6.5",
  "IELTS 7.0",
  "IELTS 7.5",
  "IELTS 8.0",
  "IELTS 8.0+",
] as const);

/** Китайский. Отдельного списка HSK в анкете нет; поле карточки `chinese_level_hsk` — текст до 40. */
export const ADMISSIONS_DIRECT_CHINESE = Object.freeze([
  "Нет",
  "HSK 1",
  "HSK 2",
  "HSK 3",
  "HSK 4",
  "HSK 5",
  "HSK 6",
] as const);

export const ADMISSIONS_DIRECT_MAX_PAYMENTS = 20;

export type AdmissionsDirectPaymentDraft = Readonly<{ amount: string; currency: string; paidOn: string }>;

export type AdmissionsDirectDraft = Readonly<{
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  birthDate: string;
  age: string;
  parentRelation: string;
  parentFirstName: string;
  parentLastName: string;
  parentPhone: string;
  country: string;
  degree: string;
  program: string;
  intake: string;
  educationCurrent: string;
  english: string;
  chinese: string;
  /** Куратор: id членства или "" — без куратора («Ждут куратора»). */
  curator: string;
  stage: string;
  costAmount: string;
  costCurrency: string;
  signedOn: string;
  payments: readonly AdmissionsDirectPaymentDraft[];
  /**
   * Продажник, от которого пришёл клиент (27.11.2026, решение владельца): имя словами, по желанию. Отдельного поля в базе нет —
   * имя уходит в заметку дела строкой «Продажник: …» (`admissionsDirectNote`), её видит куратор.
   */
  salesName: string;
  note: string;
}>;

export const EMPTY_ADMISSIONS_DIRECT_DRAFT: AdmissionsDirectDraft = Object.freeze({
  firstName: "", lastName: "", phone: "", email: "", birthDate: "", age: "",
  parentRelation: "", parentFirstName: "", parentLastName: "", parentPhone: "",
  country: "", degree: "", program: "", intake: "",
  educationCurrent: "", english: "", chinese: "",
  curator: "", stage: "new",
  costAmount: "", costCurrency: "USD", signedOn: "",
  payments: [],
  salesName: "",
  note: "",
});

/** Полезная нагрузка RPC — ровно та форма, которую принимает 281. */
export type AdmissionsDirectPayload = Readonly<{
  student: Readonly<{
    name: string; firstName?: string; lastName?: string; phone?: string; email?: string; birthDate?: string; age?: number;
  }>;
  parent?: Readonly<{ relation: AdmissionsDirectParentRelation; firstName?: string; lastName?: string; phone?: string }>;
  route: Readonly<{ country: PlatformApplicationCountry; degree?: string; program?: string; intake?: string }>;
  education?: Readonly<{ current?: string; english?: string; chinese?: string }>;
  curatorMembershipId: string | null;
  pipelineStage: AdmissionsPipelineStage;
  money?: Readonly<{
    cost?: Readonly<{ amountMinor: number; currency: AdmissionsDirectCurrency }>;
    signedOn?: string;
    payments?: readonly Readonly<{ amountMinor: number; currency: AdmissionsDirectCurrency; paidOn: string }>[];
  }>;
  note?: string;
}>;

/** Продажник в заметке дела: строка «Продажник: Имя» перед тем, что написал сотрудник. */
export const ADMISSIONS_DIRECT_SALES_NOTE_PREFIX = "Продажник: ";
export const ADMISSIONS_DIRECT_SALES_NAME_MAX = 80;
/** Предел базы (281) — на всю заметку дела, вместе со строкой «Продажник». */
export const ADMISSIONS_DIRECT_NOTE_MAX = 3500;

/** Имя продажника, каким оно идёт в заметку: без пробелов по краям, подряд идущие пробельные знаки — один пробел. */
const salesNameOf = (value: string): string => value.trim().replace(/\s+/gu, " ");

/**
 * Заметка дела из формы: строка «Продажник: Имя» (если имя есть), под ней — то, что написал сотрудник.
 * Строка «Продажник» не всегда первая в заметке, которую хранит база: при одном возрасте 281 ставит выше «Возраст: …».
 * Пустое имя и пустая заметка ничего не добавляют; обе пустые — "".
 */
export function admissionsDirectNote(salesName: string, note: string): string {
  const name = salesNameOf(salesName);
  return [name ? `${ADMISSIONS_DIRECT_SALES_NOTE_PREFIX}${name}` : "", note.trim()].filter(Boolean).join("\n");
}

/**
 * Сколько знаков остаётся на «Что важно знать куратору»: предел базы один на всю заметку дела, а строка «Продажник: Имя»
 * с переводом строки занимает его часть. Без имени — весь предел. Ту же цифру проверяет `buildAdmissionsDirectPayload`.
 */
export function admissionsDirectNoteLimit(salesName: string): number {
  const name = salesNameOf(salesName);
  const taken = name ? ADMISSIONS_DIRECT_SALES_NOTE_PREFIX.length + name.length + 1 : 0;
  return Math.max(0, ADMISSIONS_DIRECT_NOTE_MAX - taken);
}

const NOTE_ERROR = "Заметка: не больше 3 500 символов.";
const NOTE_WITH_SALES_ERROR = "Заметка вместе со строкой «Продажник» — не больше 3 500 символов.";

export type AdmissionsDirectField =
  | "firstName" | "lastName" | "phone" | "email" | "birthDate" | "age"
  | "parentRelation" | "parentFirstName" | "parentLastName" | "parentPhone"
  | "country" | "degree" | "program" | "intake"
  | "educationCurrent" | "english" | "chinese"
  | "curator" | "stage" | "costAmount" | "costCurrency" | "signedOn" | "payments" | "salesName" | "note";

export type AdmissionsDirectErrors = Readonly<Partial<Record<AdmissionsDirectField, string>>>;

export type AdmissionsDirectBuild =
  | Readonly<{ ok: true; payload: AdmissionsDirectPayload }>
  | Readonly<{ ok: false; errors: AdmissionsDirectErrors; paymentErrors: readonly (string | null)[] }>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINE_CONTROL = /[\u0000-\u001f\u007f]/u;
const NOTE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** Знаки, которые можно набрать в телефоне: цифры, «+» в начале, пробелы, скобки, точки, дефисы. */
const PHONE_SHAPE = /^\+?[\d\s().-]{7,40}$/u;
const MAX_MINOR = 1_000_000_000_000;

const AMOUNT_ERROR = "Сумма: число от 0, до двух знаков после запятой.";

/** Отказ неверной суммы: непомерно большая — словами остальных денежных форм (проверка 30.12.2026, №53), прочее — формат. */
const amountError = (value: string): string =>
  moneyInputProblem(value.replace(/\s/gu, "")) === "tooLarge" ? `${moneyInputWords.tooLarge}.` : AMOUNT_ERROR;

/** Сумма из поля в минимальных единицах: «1 500», «1500,50», «0». "" — пусто, null — неверно. Ноль допустим. */
export function amountToMinor(value: string): number | "" | null {
  const normalized = value.replace(/[\s  ]/gu, "").replace(",", ".");
  if (normalized === "") return "";
  if (!/^\d{1,11}(\.\d{1,2})?$/u.test(normalized)) return null;
  const [whole, cents = ""] = normalized.split(".");
  const minor = Number(whole) * 100 + Number(cents.padEnd(2, "0"));
  return minor >= 0 && minor <= MAX_MINOR ? minor : null;
}

/** Сумма из минимальных единиц для поля и подписи: 150000 → «1 500», 150050 → «1 500,50». */
export function minorToAmount(minor: number): string {
  const whole = Math.floor(minor / 100).toLocaleString("ru-RU").replace(/ /gu, " ");
  const cents = minor % 100;
  return cents === 0 ? whole : `${whole},${String(cents).padStart(2, "0")}`;
}

/**
 * Телефон в одном виде E.164 («+», код страны, номер), как `admissions_direct_phone` в 281;
 * null, если номер так не прочитать. Номер Кыргызстана можно без «+»: «0555 123 456» и
 * «996 555 123 456» становятся «+996555123456» (после +996 ровно 9 цифр, лишний «0» убирается).
 * «00» перед кодом страны равен «+». Другой номер без «+» неоднозначен.
 */
export function admissionsDirectPhone(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length > 40 || !PHONE_SHAPE.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/gu, "");
  let canonical = trimmed.startsWith("+") ? `+${digits}`
    : /^00[1-9]/u.test(digits) ? `+${digits.slice(2)}`
      : /^0\d{9}$/u.test(digits) ? `+996${digits.slice(1)}`
        : /^996\d{9}$/u.test(digits) ? `+${digits}`
          : null;
  if (canonical === null) return null;
  if (/^\+9960\d{9}$/u.test(canonical)) canonical = `+996${canonical.slice(5)}`;
  if (canonical.startsWith("+996")) return /^\+996\d{9}$/u.test(canonical) ? canonical : null;
  return /^\+[1-9]\d{6,14}$/u.test(canonical) ? canonical : null;
}

/**
 * Записанный у клиента номер для показа: «+996 700 12 46 64». Форма лида и сайт принимают номер Кыргызстана и без кода
 * страны («0700…», «700…»): прочитанный как международный он стал бы чужим, поэтому код дописывает то же правило, каким
 * база узнаёт клиента по звонку (`person_phone_match_keys`, 281). Номер другой страны без «+» неоднозначен, как и запись
 * со словами («… доб. 2»): он стоит так, как записан. null — номера нет.
 */
export function storedPhoneText(stored: string | null | undefined): string | null {
  const typed = stored?.trim() ?? "";
  const bare = /^(?:9960)?(\d{9})$/u.exec(typed.replace(/[\s().-]/gu, ""));
  const full = admissionsDirectPhone(bare ? `+996${bare[1]}` : typed);
  return formatFullPhone(full) ?? (typed || null);
}

const PHONE_ERROR = "Телефон с кодом страны, например +996 555 123 456. Номер Кыргызстана можно и так: 0555 123 456.";

function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/** Сегодня в Бишкеке (UTC+6), как `today` в 281; расчёт — общий `bishkekDay`. */
export function bishkekToday(now: Date = new Date()): string {
  return bishkekDay(now);
}

function isCurrency(value: string): value is AdmissionsDirectCurrency {
  return (ADMISSIONS_DIRECT_CURRENCIES as readonly string[]).includes(value);
}
function isStage(value: string): value is AdmissionsPipelineStage {
  return (ADMISSIONS_PIPELINE_STAGES as readonly string[]).includes(value);
}
function isCountry(value: string): value is PlatformApplicationCountry {
  return (PLATFORM_APPLICATION_COUNTRIES as readonly string[]).includes(value);
}

const TEXT_LIMITS = {
  firstName: 60, lastName: 60, parentFirstName: 60, parentLastName: 60,
  degree: 60, program: 100, intake: 30, educationCurrent: 100, english: 60, chinese: 40,
} as const satisfies Partial<Record<AdmissionsDirectField, number>>;

/**
 * Черновик формы → нагрузка RPC. Те же правила, что у 281: имя и страна
 * обязательны; телефон в виде E.164 (`admissionsDirectPhone`), почта по форме
 * контакта; дата рождения, дата договора и даты оплат не позже сегодня,
 * возраст 5–99; родитель — мама или папа; оплаты с суммой, валютой и датой, в
 * валюте договора не больше стоимости. Стоимость может быть 0; оплата 0 не
 * записывается вовсе. `today` — день в Бишкеке.
 */
export function buildAdmissionsDirectPayload(draft: AdmissionsDirectDraft, today: string = bishkekToday()): AdmissionsDirectBuild {
  const errors: Partial<Record<AdmissionsDirectField, string>> = {};
  const text = (field: keyof typeof TEXT_LIMITS): string | undefined => {
    const value = draft[field].trim();
    if (value === "") return undefined;
    if (value.length > TEXT_LIMITS[field] || LINE_CONTROL.test(value)) {
      errors[field] = `Не больше ${TEXT_LIMITS[field]} символов в одну строку.`;
      return undefined;
    }
    return value;
  };
  const choice = (field: "educationCurrent" | "english" | "chinese", options: readonly string[], message: string): string | undefined => {
    const value = draft[field].trim();
    if (value === "") return undefined;
    if (!options.includes(value)) {
      errors[field] = message;
      return undefined;
    }
    return value;
  };

  const firstName = text("firstName");
  const lastName = text("lastName");
  if (!firstName && !errors.firstName) errors.firstName = "Укажите имя студента.";

  const phone = draft.phone.trim();
  if (phone && admissionsDirectPhone(phone) === null) errors.phone = PHONE_ERROR;
  const email = draft.email.trim();
  if (email && (email.length > 120 || !EMAIL_PATTERN.test(email))) errors.email = "Проверьте почту.";

  const birthDate = draft.birthDate.trim();
  if (birthDate && (!isCalendarDate(birthDate) || birthDate < "1940-01-01" || birthDate > today)) {
    errors.birthDate = "Дата рождения не может быть позже сегодняшнего дня.";
  }
  const ageText = draft.age.trim();
  const age = ageText === "" ? undefined : Number(ageText);
  // Возраст нужен только без даты рождения: с датой поле выключено и не отправляется.
  if (!birthDate && age !== undefined && !isStudentAge(ageText)) errors.age = `Возраст: целое число от ${STUDENT_AGE.min} до ${STUDENT_AGE.max}.`;

  const parentFirstName = text("parentFirstName");
  const parentLastName = text("parentLastName");
  const parentPhone = draft.parentPhone.trim();
  if (parentPhone && admissionsDirectPhone(parentPhone) === null) errors.parentPhone = PHONE_ERROR;
  const parentGiven = Boolean(parentFirstName || parentLastName || parentPhone);
  const relation = draft.parentRelation;
  if (parentGiven && relation !== "mother" && relation !== "father") errors.parentRelation = "Выберите, кто это: мама или папа.";

  const country = draft.country;
  if (!isCountry(country)) errors.country = "Выберите страну.";
  const degree = draft.degree.trim();
  if (degree && !ADMISSIONS_DIRECT_DEGREES.includes(degree)) errors.degree = "Выберите ступень из списка.";
  const program = text("program");
  const intake = text("intake");
  const educationCurrent = choice("educationCurrent", ADMISSIONS_DIRECT_EDUCATION_CURRENT, "Выберите, где учится сейчас, из списка.");
  const english = choice("english", ADMISSIONS_DIRECT_ENGLISH, "Выберите уровень английского из списка.");
  const chinese = choice("chinese", ADMISSIONS_DIRECT_CHINESE, "Выберите уровень китайского из списка.");

  const curator = draft.curator.trim();
  if (curator && !UUID_PATTERN.test(curator)) errors.curator = "Выберите куратора из списка.";
  // Этап — шаг доски направления страны дела (файлы `src/content/pipelines/admissions`, уровень 1).
  if (!isStage(draft.stage) || (isCountry(country) && !isStageOnBoard(draft.stage, admissionsPipelineDirectionOfCountry(country)))) {
    errors.stage = "Выберите этап.";
  }

  const costMinor = amountToMinor(draft.costAmount);
  if (costMinor === null) errors.costAmount = amountError(draft.costAmount);
  if (costMinor !== "" && costMinor !== null && !isCurrency(draft.costCurrency)) errors.costCurrency = "Выберите валюту.";
  const signedOn = draft.signedOn.trim();
  // Договор студента, который пришёл с деньгами, уже подписан: дата не позже сегодня, как в 281.
  // Оплата раньше даты договора допустима (предоплата).
  if (signedOn && (!isCalendarDate(signedOn) || signedOn < "2000-01-01" || signedOn > today)) {
    errors.signedOn = "Укажите дату договора, не позже сегодняшнего дня.";
  }

  if (draft.payments.length > ADMISSIONS_DIRECT_MAX_PAYMENTS) errors.payments = `Не больше ${ADMISSIONS_DIRECT_MAX_PAYMENTS} оплат.`;
  // Полученные деньги оплачены сегодня или раньше (день в Бишкеке), как в 281.
  const paymentErrors = draft.payments.map((payment): string | null => {
    const minor = amountToMinor(payment.amount);
    if (minor === "" || minor === null) return amountError(payment.amount);
    // Оплата 0 — «ничего не получено»: строка не записывается (решение владельца 17.11.2026).
    if (minor === 0) return null;
    if (!isCurrency(payment.currency)) return "Выберите валюту.";
    if (!isCalendarDate(payment.paidOn) || payment.paidOn < "2000-01-01" || payment.paidOn > today) {
      return "Укажите дату оплаты, не позже сегодняшнего дня.";
    }
    return null;
  });
  const payments = draft.payments.map((payment) => ({
    amountMinor: amountToMinor(payment.amount) as number,
    currency: payment.currency as AdmissionsDirectCurrency,
    paidOn: payment.paidOn,
  })).filter((payment) => payment.amountMinor > 0);
  if (!errors.payments && typeof costMinor === "number" && isCurrency(draft.costCurrency) && paymentErrors.every((e) => e === null)) {
    const sameCurrency = payments.filter((p) => p.currency === draft.costCurrency).reduce((sum, p) => sum + p.amountMinor, 0);
    if (sameCurrency > costMinor) errors.payments = `Получено больше стоимости договора в ${draft.costCurrency}.`;
  }

  // Имя продажника и заметка проверяются каждое само по себе: ошибка имени не раскрывает пустую «Заметку» (ревью #1614).
  const salesName = salesNameOf(draft.salesName);
  const salesNameInvalid = salesName.length > ADMISSIONS_DIRECT_SALES_NAME_MAX || LINE_CONTROL.test(salesName);
  if (salesNameInvalid) errors.salesName = `Продажник: одной строкой, не больше ${ADMISSIONS_DIRECT_SALES_NAME_MAX} символов.`;
  const typedNote = draft.note.trim();
  // Предел базы — на заметку целиком, со строкой «Продажник»; неверное имя в длину заметки не считается: оно уже названо ошибкой.
  const note = admissionsDirectNote(salesNameInvalid ? "" : salesName, typedNote);
  if (NOTE_CONTROL.test(typedNote)) errors.note = NOTE_ERROR;
  else if (note.length > ADMISSIONS_DIRECT_NOTE_MAX) errors.note = salesName && !salesNameInvalid ? NOTE_WITH_SALES_ERROR : NOTE_ERROR;

  if (Object.keys(errors).length > 0 || paymentErrors.some((e) => e !== null)) {
    return { ok: false, errors, paymentErrors };
  }

  const name = [firstName, lastName].filter(Boolean).join(" ");
  const education = { current: educationCurrent, english, chinese };
  const money = {
    cost: typeof costMinor === "number" ? { amountMinor: costMinor, currency: draft.costCurrency as AdmissionsDirectCurrency } : undefined,
    signedOn: signedOn || undefined,
    payments: payments.length > 0 ? payments : undefined,
  };
  const payload: AdmissionsDirectPayload = {
    student: compact({
      name, firstName, lastName, phone: phone || undefined, email: email || undefined,
      birthDate: birthDate || undefined, age: birthDate ? undefined : age,
    }) as AdmissionsDirectPayload["student"],
    ...(parentGiven ? {
      parent: compact({ relation: relation as AdmissionsDirectParentRelation, firstName: parentFirstName, lastName: parentLastName,
        phone: parentPhone || undefined }) as NonNullable<AdmissionsDirectPayload["parent"]>,
    } : {}),
    route: compact({ country: country as PlatformApplicationCountry, degree: degree || undefined, program, intake }) as AdmissionsDirectPayload["route"],
    ...(Object.values(education).some(Boolean) ? { education: compact(education) } : {}),
    curatorMembershipId: curator || null,
    pipelineStage: draft.stage as AdmissionsPipelineStage,
    ...(Object.values(money).some((value) => value !== undefined) ? { money: compact(money) } : {}),
    ...(note ? { note } : {}),
  };
  return { ok: true, payload };
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function optionalText(value: unknown, max: number): boolean {
  return value === undefined || (typeof value === "string" && value.trim() === value && value.length > 0
    && value.length <= max && !LINE_CONTROL.test(value));
}
function optionalChoice(value: unknown, options: readonly string[]): boolean {
  return value === undefined || (typeof value === "string" && options.includes(value));
}

/**
 * Server action: нагрузка из браузера, проверенная ещё раз по форме контракта.
 * Возвращает её же (как `AdmissionsDirectPayload`) или null. Значения
 * проверяет база; здесь отсекаются чужие ключи и типы.
 */
export function parseAdmissionsDirectPayload(input: unknown): AdmissionsDirectPayload | null {
  if (!isRecord(input) || !exactKeys(input, ["student", "parent", "route", "education", "curatorMembershipId", "pipelineStage", "money", "note"])) return null;
  const { student, parent, route, education, curatorMembershipId, pipelineStage, money, note } = input;
  if (!isRecord(student) || !exactKeys(student, ["name", "firstName", "lastName", "phone", "email", "birthDate", "age"])
    || typeof student.name !== "string" || !optionalText(student.name, 200)
    || !optionalText(student.firstName, 60) || !optionalText(student.lastName, 60) || !optionalText(student.phone, 40)
    || !optionalText(student.email, 120) || !(student.birthDate === undefined || (typeof student.birthDate === "string" && isCalendarDate(student.birthDate)))
    || !(student.age === undefined || (Number.isInteger(student.age) && (student.age as number) >= STUDENT_AGE.min && (student.age as number) <= STUDENT_AGE.max))) return null;
  if (parent !== undefined && (!isRecord(parent) || !exactKeys(parent, ["relation", "firstName", "lastName", "phone"])
    || (parent.relation !== "mother" && parent.relation !== "father")
    || !optionalText(parent.firstName, 60) || !optionalText(parent.lastName, 60) || !optionalText(parent.phone, 40))) return null;
  if (!isRecord(route) || !exactKeys(route, ["country", "degree", "program", "intake"]) || typeof route.country !== "string"
    || !isCountry(route.country) || !optionalText(route.degree, 60) || !optionalText(route.program, 100) || !optionalText(route.intake, 30)) return null;
  if (education !== undefined && (!isRecord(education) || !exactKeys(education, ["current", "english", "chinese"])
    || !optionalChoice(education.current, ADMISSIONS_DIRECT_EDUCATION_CURRENT)
    || !optionalChoice(education.english, ADMISSIONS_DIRECT_ENGLISH)
    || !optionalChoice(education.chinese, ADMISSIONS_DIRECT_CHINESE))) return null;
  if (!(curatorMembershipId === null || (typeof curatorMembershipId === "string" && UUID_PATTERN.test(curatorMembershipId)))) return null;
  if (typeof pipelineStage !== "string" || !isStage(pipelineStage)
    || !isStageOnBoard(pipelineStage, admissionsPipelineDirectionOfCountry(route.country))) return null;
  if (money !== undefined) {
    if (!isRecord(money) || !exactKeys(money, ["cost", "signedOn", "payments"])) return null;
    const { cost, signedOn, payments } = money;
    const amount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_MINOR;
    if (cost !== undefined && (!isRecord(cost) || !exactKeys(cost, ["amountMinor", "currency"]) || !amount(cost.amountMinor)
      || typeof cost.currency !== "string" || !isCurrency(cost.currency))) return null;
    if (signedOn !== undefined && (typeof signedOn !== "string" || !isCalendarDate(signedOn))) return null;
    if (payments !== undefined && (!Array.isArray(payments) || payments.length === 0 || payments.length > ADMISSIONS_DIRECT_MAX_PAYMENTS
      || !payments.every((payment) => isRecord(payment) && exactKeys(payment, ["amountMinor", "currency", "paidOn"])
        && amount(payment.amountMinor) && (payment.amountMinor as number) > 0 && typeof payment.currency === "string" && isCurrency(payment.currency)
        && typeof payment.paidOn === "string" && isCalendarDate(payment.paidOn)))) return null;
  }
  if (note !== undefined && (typeof note !== "string" || note.trim() !== note || note.length === 0 || note.length > ADMISSIONS_DIRECT_NOTE_MAX || NOTE_CONTROL.test(note))) return null;
  return input as AdmissionsDirectPayload;
}

/**
 * Ответ server action. `field` — поле, которое назвала база (`admissions_direct_invalid:<ключ>`).
 * `curator_forbidden` — право есть, но этого куратора (или «Без куратора») актёр назвать не может;
 * `lead_exists` — у человека с тем же телефоном или почтой открытый лид в продажах (база без миграции 378; с ней
 * команда сотрудника этот лид забирает, и в ответе `saved` приходит `leadTaken: true`).
 */
export type AdmissionsDirectResult =
  | Readonly<{ status: "saved"; studentCaseId: string; state: "active" | "pending"; leadTaken?: boolean }>
  | Readonly<{ status: "invalid"; field: string | null }>
  | Readonly<{ status: "lead_exists"; leadId?: string | null }>
  | Readonly<{ status: "forbidden" | "curator_forbidden" | "case_exists" | "request_conflict" | "unavailable" }>;

/** Ключ нагрузки из ошибки базы → поле формы. */
const SERVER_FIELDS: Readonly<Record<string, AdmissionsDirectField>> = {
  name: "firstName", firstName: "firstName", lastName: "lastName", phone: "phone", email: "email", birthDate: "birthDate",
  age: "age", relation: "parentRelation", parentFirstName: "parentFirstName", parentLastName: "parentLastName",
  parentPhone: "parentPhone", country: "country", degree: "degree",
  program: "program", intake: "intake", current: "educationCurrent", english: "english", chinese: "chinese",
  curator: "curator", curatorMembershipId: "curator", pipelineStage: "stage", cost: "costAmount", costCurrency: "costCurrency",
  signedOn: "signedOn", payments: "payments", payment: "payments", paidOn: "payments", paymentsExceedCost: "payments", note: "note",
};

export function admissionsDirectServerField(key: string | null): AdmissionsDirectField | null {
  return key !== null && Object.hasOwn(SERVER_FIELDS, key) ? SERVER_FIELDS[key] : null;
}

/**
 * Куда вести после сохранения: дело в работе открывается целиком; дело без
 * куратора — строкой в «Ждут куратора»: там его назначают Руководитель
 * поступления и Admin (правило 248/281), оттуда же открывается само дело.
 */
export function admissionsDirectCaseHref(result: Readonly<{ studentCaseId: string; state: "active" | "pending" }>): string {
  return result.state === "active"
    ? `/profile?case=${result.studentCaseId}`
    : `/profile?view=needs_curator&open=${result.studentCaseId}`;
}

/** Слова ответа. Без технических кодов; что делать дальше — в самой фразе. */
export function admissionsDirectMessage(result: AdmissionsDirectResult): string {
  switch (result.status) {
    case "saved": return `${result.leadTaken ? "Лид из продаж перенесён в дело. " : ""}${result.state === "active" ? "Студент добавлен. Открываем дело." : "Студент добавлен и ждёт куратора. Открываем «Ждут куратора»."}`;
    case "invalid": return result.field === "paymentsExceedCost"
      ? "Получено больше стоимости договора в той же валюте. Проверьте суммы."
      : result.field === "curator" ? "Этого сотрудника нельзя назначить куратором. Выберите другого."
      : result.field === null ? "Проверьте поля формы и повторите." : "Проверьте отмеченные поля.";
    case "forbidden": return "Нет права добавлять студентов. Если оно должно быть, попросите администратора проверить вашу роль.";
    case "curator_forbidden": return "Этого куратора вы назначить не можете. Выберите куратора своего отдела или оставьте «Без куратора».";
    case "case_exists": return "У человека с этим телефоном или почтой уже есть открытое дело. Найдите его в «Студентах».";
    case "lead_exists": return "Этот человек уже есть в продажах как открытый лид, например после звонка. Дело появится, когда продажи передадут его в поступление.";
    case "request_conflict": return "Этот запрос уже использован с другими данными. Обновите страницу и заполните форму снова.";
    case "unavailable": return "Сохранение не подтверждено. Данные остались в форме; безопасно повторите.";
  }
}

/**
 * Этап черновика после выбора страны: этап не трогали руками (он входной у прежней страны) или его нет на доске новой
 * страны — входной шаг новой (Китай — «Сбор документов»); иначе выбранный этап остаётся.
 */
export function admissionsDirectStageForCountry(previousCountry: string, stage: string, nextCountry: string): string {
  const previousEntry = entryStage(admissionsPipelineDirectionOfCountry(previousCountry));
  const next = admissionsPipelineDirectionOfCountry(nextCountry);
  return stage === previousEntry || !isStageOnBoard(stage, next) ? entryStage(next) : stage;
}
