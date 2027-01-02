/**
 * «ИИ-агент → Автоответчик» P4 (docs/archive/plans/2026-10-06-ai-agent-plan.md §11,
 * §12.1–12.2, §18 Q5–Q9, Q11; ADR 0031): чистый контракт раздела, журнала,
 * утренней сводки и переключателя «Автоответчик в этом чате» — без React и
 * без сервера. Его читают страница, клиентские формы, маршрут чата и тесты.
 *
 * Что можно и что нельзя, решает база (275–277): включает любой сотрудник
 * (Q9), но только с согласием администратора (PT412) и правом отвечать в WhatsApp;
 * первое включение — всегда «Проверка без отправки»; «Отвечает» — после трёх
 * ночей проверки и подтверждённой строки о помощнике; паузу снимает только
 * человек. Здесь — форма данных, слова и проверки ввода до записи.
 */
import { AI_ADMIN_CONSENT_REQUIRED_LINE, AI_CONSENT_MISSING_AUTOSEND_LINE } from "../ai-agents/consent.ts";
import { PLATFORM_ORGANIZATION_TIMEZONE } from "../platform-organization-time.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CODE = /^[a-z][a-z0-9_]{0,63}$/u;

export class AiAutosendShapeError extends Error {
  constructor() {
    super("ai_agent_shape_invalid");
    this.name = "AiAutosendShapeError";
  }
}
const invalid = (): never => { throw new AiAutosendShapeError(); };
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const int = (value: unknown, min: number, max: number): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
const text = (value: unknown, limit: number): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : null;
const iso = (value: unknown): string | null =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
const uuid = (value: unknown): string | null => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null);

// ------------------------------------------------------------------ settings

export const AI_AUTOSEND_DAYS = Object.freeze(["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const);
export type AiAutosendDay = (typeof AI_AUTOSEND_DAYS)[number];
export const AI_AUTOSEND_DAY_LABEL: Readonly<Record<AiAutosendDay, string>> = Object.freeze({
  mon: "Пн", tue: "Вт", wed: "Ср", thu: "Чт", fri: "Пт", sat: "Сб", sun: "Вс",
});
export const AI_AUTOSEND_DAY_NAME: Readonly<Record<AiAutosendDay, string>> = Object.freeze({
  mon: "Понедельник", tue: "Вторник", wed: "Среда", thu: "Четверг", fri: "Пятница", sat: "Суббота", sun: "Воскресенье",
});
export const AI_AUTOSEND_LANGUAGES = Object.freeze(["ru", "ky", "en"] as const);
export type AiAutosendLanguage = (typeof AI_AUTOSEND_LANGUAGES)[number];
export const AI_AUTOSEND_LANGUAGE_LABEL: Readonly<Record<AiAutosendLanguage, string>> = Object.freeze({
  ru: "Русский", ky: "Кыргызча", en: "English",
});

/** Пределы базы (275, CHECK): ниже — можно, выше — нельзя. */
export const AI_AUTOSEND_LIMIT_CEILING = Object.freeze({ limitChatHour: 4, limitChatNight: 8, limitNumberHour: 30 });
export const AI_AUTOSEND_DELAY_RANGE = Object.freeze({ min: 30, max: 90 });
export const AI_AUTOSEND_MAX_SPANS = 2;
export const AI_AUTOSEND_MAX_OVERRIDES = 50;
export const AI_AUTOSEND_OVERRIDE_MAX_DAYS = 31;
export const AI_AUTOSEND_MAX_LIVE_TEST = 3;
export const AI_AUTOSEND_SHADOW_NIGHTS_REQUIRED = 3;
export const AI_AUTOSEND_PHRASE_LIMIT = 300;
export const AI_AUTOSEND_DAY_TOKEN = "{day}";

export type AiAutosendSpan = Readonly<{ from: string; to: string }>;
export type AiAutosendSchedule = Readonly<Record<AiAutosendDay, readonly AiAutosendSpan[]>>;
export type AiAutosendOverride = Readonly<{ from: string; to: string; mode: "on" | "off" }>;
export type AiAutosendPhrase = Readonly<{ text: string; confirmed: boolean }>;
export type AiAutosendPhrases = Readonly<Record<AiAutosendLanguage, Readonly<{ tomorrow: AiAutosendPhrase; day: AiAutosendPhrase }>>>;
export type AiAutosendDisclosure = Readonly<Record<AiAutosendLanguage, AiAutosendPhrase>>;

/**
 * Всё, что сотрудник меняет одной кнопкой «Сохранить» — ключи `p_patch` у
 * `ai_agent_autosend_save_v1` и `settings` у `ai_agent_autosend_v1` (277).
 * Часовой пояс в настройках не меняется (CHECK `Asia/Bishkek`).
 */
export type AiAutosendSettings = Readonly<{
  schedule: AiAutosendSchedule;
  dateOverrides: readonly AiAutosendOverride[];
  /** ISO: 1 — понедельник … 7 — воскресенье. */
  workingDays: readonly number[];
  delayMinSeconds: number;
  delayMaxSeconds: number;
  limitChatHour: number;
  limitChatNight: number;
  limitNumberHour: number;
  phrases: AiAutosendPhrases;
  disclosureEnabled: boolean;
  disclosure: AiAutosendDisclosure;
  liveTestConversationIds: readonly string[];
}>;
export const AI_AUTOSEND_LIMIT_KEYS = Object.freeze(["limitChatHour", "limitChatNight", "limitNumberHour"] as const);
export type AiAutosendLimitKey = (typeof AI_AUTOSEND_LIMIT_KEYS)[number];

/** Кто поставил паузу (275): сотрудник, агент (модель ИИ), CRM (отправка) или база. */
export type AiAutosendPauseKind = "user" | "agent" | "service" | "system";
export type AiAutosendPause = Readonly<{ code: string; byKind: AiAutosendPauseKind; at: string | null; reasonRu: string | null }>;

/** Финальная фраза, если бы клиент написал сейчас (по-русски), — подсказка к настройкам. */
export type AiAutosendFinalPhraseNow = Readonly<{ text: string; callDate: string | null; confirmed: boolean }>;

export type AiAutosendState = Readonly<{
  version: number;
  enabled: boolean;
  shadowMode: boolean;
  settings: AiAutosendSettings;
  timezone: string;
  responsible: Readonly<{ membershipId: string; name: string }> | null;
  enabledAt: string | null;
  pause: AiAutosendPause | null;
  /** Интервал по расписанию сейчас (§11): внутри — до какого времени; вне — когда следующий. */
  window: Readonly<{ inside: boolean; start: string | null; end: string | null; nextStart: string | null }>;
  shadowNights: number;
  shadowNightsRequired: number;
  consentRecorded: boolean;
  /** У смотрящего есть право отвечать в WhatsApp: без него включить нельзя (он станет ответственным). */
  canSend: boolean;
  /** Право ai.agent.manage: настройки, выключатель, режим и пауза. */
  canManage: boolean;
  finalPhraseNow: AiAutosendFinalPhraseNow | null;
  lastSummaryId: string | null;
  /** Имена чатов живого теста — из чтения диалогов CRM (277 отдаёт только id); чужой чат — без имени. */
  liveTestTitles: Readonly<Record<string, string>>;
}>;

function normalizeSpan(raw: unknown): AiAutosendSpan {
  if (!isObject(raw) || typeof raw.from !== "string" || typeof raw.to !== "string" || !TIME.test(raw.from) || !TIME.test(raw.to)) return invalid();
  return Object.freeze({ from: raw.from, to: raw.to });
}
function normalizePhrase(raw: unknown): AiAutosendPhrase {
  if (!isObject(raw) || typeof raw.text !== "string" || typeof raw.confirmed !== "boolean") return invalid();
  return Object.freeze({ text: raw.text.slice(0, AI_AUTOSEND_PHRASE_LIMIT), confirmed: raw.confirmed });
}

export function normalizeAiAutosendSettings(raw: unknown): AiAutosendSettings {
  if (!isObject(raw) || !isObject(raw.schedule) || !Array.isArray(raw.dateOverrides) || !Array.isArray(raw.workingDays)
    || !isObject(raw.phrases) || !isObject(raw.disclosure)) return invalid();
  const schedule = raw.schedule, phrases = raw.phrases, disclosure = raw.disclosure;
  const delayMinSeconds = int(raw.delayMinSeconds, AI_AUTOSEND_DELAY_RANGE.min, AI_AUTOSEND_DELAY_RANGE.max) ?? invalid();
  const delayMaxSeconds = int(raw.delayMaxSeconds, delayMinSeconds, AI_AUTOSEND_DELAY_RANGE.max) ?? invalid();
  return Object.freeze({
    schedule: Object.freeze(Object.fromEntries(AI_AUTOSEND_DAYS.map((day) => {
      const spans = schedule[day] ?? [];
      if (!Array.isArray(spans) || spans.length > AI_AUTOSEND_MAX_SPANS) return invalid();
      return [day, Object.freeze(spans.map(normalizeSpan))];
    })) as Record<AiAutosendDay, readonly AiAutosendSpan[]>),
    dateOverrides: Object.freeze(raw.dateOverrides.slice(0, AI_AUTOSEND_MAX_OVERRIDES).map((item) => {
      if (!isObject(item) || typeof item.from !== "string" || typeof item.to !== "string" || !DATE.test(item.from) || !DATE.test(item.to)
        || (item.mode !== "on" && item.mode !== "off")) return invalid();
      return Object.freeze({ from: item.from, to: item.to, mode: item.mode });
    })),
    workingDays: Object.freeze([...new Set(raw.workingDays.map((day) => int(day, 1, 7) ?? invalid()))].sort((left, right) => left - right)),
    delayMinSeconds,
    delayMaxSeconds,
    limitChatHour: int(raw.limitChatHour, 1, AI_AUTOSEND_LIMIT_CEILING.limitChatHour) ?? invalid(),
    limitChatNight: int(raw.limitChatNight, 1, AI_AUTOSEND_LIMIT_CEILING.limitChatNight) ?? invalid(),
    limitNumberHour: int(raw.limitNumberHour, 1, AI_AUTOSEND_LIMIT_CEILING.limitNumberHour) ?? invalid(),
    phrases: Object.freeze(Object.fromEntries(AI_AUTOSEND_LANGUAGES.map((language) => {
      const pair = phrases[language];
      if (!isObject(pair)) return invalid();
      return [language, Object.freeze({ tomorrow: normalizePhrase(pair.tomorrow), day: normalizePhrase(pair.day) })];
    })) as AiAutosendPhrases),
    disclosureEnabled: raw.disclosureEnabled === true,
    disclosure: Object.freeze(Object.fromEntries(AI_AUTOSEND_LANGUAGES.map((language) => [language, normalizePhrase(disclosure[language])])) as AiAutosendDisclosure),
    liveTestConversationIds: Object.freeze((Array.isArray(raw.liveTestConversationIds) ? raw.liveTestConversationIds : [])
      .slice(0, AI_AUTOSEND_MAX_LIVE_TEST).map((value) => uuid(value) ?? invalid())),
  });
}

const PAUSE_KINDS: readonly AiAutosendPauseKind[] = ["user", "agent", "service", "system"];

/** Ответ `ai_agent_autosend_v1` (277): `{settings, state, lastSummary, canManage, canSend, version}`. */
export function normalizeAiAutosendState(value: unknown): AiAutosendState {
  if (!isObject(value) || !isObject(value.state) || typeof value.canManage !== "boolean" || typeof value.canSend !== "boolean") return invalid();
  const state = value.state;
  if (typeof state.enabled !== "boolean" || typeof state.shadowMode !== "boolean" || !isObject(state.window)) return invalid();
  const pause = state.paused;
  const window = state.window;
  const responsible = state.responsible;
  const phrase = state.finalPhraseNow;
  const settings = normalizeAiAutosendSettings(value.settings);
  return Object.freeze({
    version: int(value.version, 1, Number.MAX_SAFE_INTEGER) ?? invalid(),
    enabled: state.enabled,
    shadowMode: state.shadowMode,
    settings,
    timezone: isObject(value.settings) ? text(value.settings.timezone, 64) ?? PLATFORM_ORGANIZATION_TIMEZONE : PLATFORM_ORGANIZATION_TIMEZONE,
    responsible: isObject(responsible) && uuid(responsible.membershipId)
      ? Object.freeze({ membershipId: uuid(responsible.membershipId)!, name: text(responsible.name, 200) ?? "сотрудник" })
      : null,
    enabledAt: iso(state.enabledAt),
    pause: isObject(pause) && typeof pause.code === "string" && CODE.test(pause.code)
      ? Object.freeze({
        code: pause.code,
        byKind: PAUSE_KINDS.includes(pause.byKind as AiAutosendPauseKind) ? pause.byKind as AiAutosendPauseKind : "system",
        at: iso(pause.at),
        reasonRu: text(pause.reasonRu, 200),
      })
      : pause === null || pause === undefined ? null : invalid(),
    window: Object.freeze({
      inside: window.inside === true, start: iso(window.intervalStart), end: iso(window.intervalEnd), nextStart: iso(window.nextStart),
    }),
    shadowNights: int(state.shadowNights, 0, 100_000) ?? 0,
    shadowNightsRequired: int(state.shadowNightsRequired, 1, 100) ?? AI_AUTOSEND_SHADOW_NIGHTS_REQUIRED,
    consentRecorded: state.consentRecorded === true,
    canSend: value.canSend,
    canManage: value.canManage,
    finalPhraseNow: isObject(phrase) && text(phrase.text, AI_AUTOSEND_PHRASE_LIMIT)
      ? Object.freeze({
        text: text(phrase.text, AI_AUTOSEND_PHRASE_LIMIT)!,
        callDate: typeof phrase.callDate === "string" && DATE.test(phrase.callDate) ? phrase.callDate : null,
        confirmed: phrase.confirmed === true,
      })
      : null,
    lastSummaryId: isObject(value.lastSummary) ? uuid(value.lastSummary.id) : null,
    liveTestTitles: Object.freeze({}),
  });
}

// ------------------------------------------------------------------ words

export type AiAutosendMode = "off" | "shadow" | "live";
/** Что автоответчик делает сейчас, одним словом для чипа. */
export function aiAutosendMode(state: Pick<AiAutosendState, "enabled" | "shadowMode">): AiAutosendMode {
  if (!state.enabled) return "off";
  return state.shadowMode ? "shadow" : "live";
}
export const AI_AUTOSEND_MODE_LABEL: Readonly<Record<AiAutosendMode, string>> = Object.freeze({
  off: "Выключен", shadow: "Проверка без отправки", live: "Отвечает",
});

/** «1 ночь», «2 ночи», «5 ночей». */
export function nightsWord(count: number): string {
  const mod10 = count % 10, mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ночь`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ночи`;
  return `${count} ночей`;
}

/**
 * Почему «Отвечает» пока нельзя (277 отвечает PT412 на то же): меньше трёх
 * ночей проверки, неподтверждённые русские фразы или строка о помощнике, пауза.
 */
export function aiAutosendLiveLock(state: Pick<AiAutosendState, "shadowNights" | "shadowNightsRequired" | "settings" | "pause">): string | null {
  const left = Math.max(0, state.shadowNightsRequired - state.shadowNights);
  if (left > 0) return `Нужно ещё ${nightsWord(left)} проверки`;
  const ru = state.settings.phrases.ru;
  if (!ru.tomorrow.confirmed || !ru.day.confirmed) return "Сначала подтвердите русские финальные фразы";
  if (state.settings.disclosureEnabled && !state.settings.disclosure.ru.confirmed) return "Сначала подтвердите строку о помощнике";
  if (state.pause) return "Сначала снимите паузу";
  return null;
}

/**
 * Почему чаты живого теста пока не добавить (277: `ai_autosend_shadow_nights_required`,
 * PT412, — на каждую запись непустого списка): ночи проверки считаются за 30
 * дней и могут убыть. null — можно.
 */
export function aiAutosendLiveTestLock(state: Pick<AiAutosendState, "shadowNights" | "shadowNightsRequired">): string | null {
  const left = Math.max(0, state.shadowNightsRequired - state.shadowNights);
  if (left === 0) return null;
  const required = state.shadowNightsRequired;
  const after = required % 10 === 1 && required % 100 !== 11 ? "ночи" : "ночей";
  // Ни одной ночи — остаток равен требованию, второй раз его не называть.
  const rest = state.shadowNights > 0 ? ` — нужно ещё ${nightsWord(left)}` : "";
  return `Чаты живого теста можно добавить после ${required} ${after} проверки без отправки${rest}.`;
}

/** Причины паузы (275, `pause_code`) словами баннера «Автоответчик на паузе: …». */
export const AI_AUTOSEND_PAUSE_REASON: Readonly<Record<string, string>> = Object.freeze({
  manual: "поставлена вручную",
  provider_down: "WhatsApp не на связи",
  provider_restricted: "WhatsApp ограничил номер (ошибка 463 или 475)",
  send_errors: "три ошибки отправки подряд",
  gemini_error: "три ошибки ИИ подряд",
  gemini_billing: "ИИ-модель не принимает запросы — баланс или доступ",
  server_switch_off: "отправка выключена на сервере",
});
export function aiAutosendPauseReason(pause: AiAutosendPause): string {
  return AI_AUTOSEND_PAUSE_REASON[pause.code] ?? pause.reasonRu?.toLocaleLowerCase("ru") ?? "автоматическая пауза";
}

/** Причины решений и пропусков (275, `ai_autosend_reason_ru`) — для сводки, где база отдаёт коды. */
export const AI_AUTOSEND_REASON_RU: Readonly<Record<string, string>> = Object.freeze({
  disabled: "Автоответчик выключен",
  agents_off: "Все ИИ-агенты выключены",
  channel_off: "Помощник выключен для этого канала",
  b2b_chat: "Чат партнёра: ночной режим его не берёт",
  student_chat: "Чат студента или клиента: ночной режим его не берёт",
  auto_send_off: "Автоответы через Wazzup не разрешены",
  channel_down: "Канал Wazzup не в работе",
  instagram_comment: "Комментарий в Instagram, а не личное сообщение",
  duplicate_of_unresolved: "Тот же текст уже отправлялся, а итог неизвестен",
  package_unavailable: "Пакет для автоответа недоступен",
  previous_part: "Предыдущая часть пакета не ушла",
  answer_not_sent: "Ответ не отправился или не подтверждён",
  no_consent: "Нет согласия на передачу текстов провайдерам ИИ",
  ai_consent_missing: "Студент не дал согласия на ИИ-помощников",
  paused: "Автоответчик на паузе",
  shadow_mode: "Режим «Проверка без отправки»",
  not_sales: "Чат не в очереди продаж",
  conversation_closed: "Чат закрыт",
  not_direct: "Не личный чат WhatsApp продаж",
  not_inbound: "Сообщение не от клиента",
  history_message: "Сообщение из импорта истории",
  not_latest: "Есть более новое сообщение клиента",
  outside_interval: "Вне расписания автоответчика",
  too_old: "Сообщение старше 5 минут",
  excluded: "Автоответчик выключен в этом чате",
  staff_active: "Сотрудник отвечал или был активен в чате последние 15 минут",
  media_only: "В сообщении только медиа",
  handed_off: "Финальная фраза уже сказана в этом интервале",
  limit_chat_hour: "Лимит ответов в чате за час",
  limit_chat_night: "Лимит ответов в чате за ночь",
  limit_number_hour: "Лимит ответов номера за час",
  source_not_allowed: "Источник не разрешён для автоответчика",
  citation_not_offered: "Цитата не из найденных фрагментов",
  open_review: "В источнике есть непроверенные пункты «Листа сверки»",
  number_unsupported: "Число не найдено в источнике",
  stop_word: "Стоп-слово обещаний или оплаты",
  link: "Ссылка в тексте",
  marker: "Пометка источника в тексте",
  too_long: "Текст длиннее 1000 символов",
  empty_text: "Пустой текст",
  phrase_mismatch: "Финальная фраза не совпадает с настройками",
  phrase_unconfirmed: "Фраза или строка-раскрытие на этом языке не подтверждены",
  no_working_day: "Не найден рабочий день для звонка",
  responsible_unavailable: "Ответственный сотрудник не может отправлять в этот чат",
  provider_down: "Сессия WhatsApp не в работе",
  send_expired: "Время отправки прошло",
  expired: "Решение не завершено вовремя",
  gemini_error: "Ошибка ИИ-модели",
  gemini_billing: "ИИ-модель: оплата или доступ",
  blocked: "ИИ-модель отклонила запрос",
  budget: "Исчерпан месячный лимит ИИ",
  server_switch_off: "Отправка выключена на сервере",
  not_live_test: "Чат убран из списка живого теста",
  receive_only: "WhatsApp подключён только на чтение",
  wazzup_ai_off: "Тексты чатов Wazzup не передаются в ИИ-модель",
  error: "Пропущено агентом",
});
/** Незнакомый код базы на экран не выводится: говорим общими словами. */
export function aiAutosendReasonRu(code: string): string {
  return Object.hasOwn(AI_AUTOSEND_REASON_RU, code) ? AI_AUTOSEND_REASON_RU[code]! : "Другая причина";
}
/** Причины чата в сводке: одна подпись — одна строка, незнакомые коды вместе идут в «Другая причина». */
function reasonCounts(reasons: Record<string, unknown>): readonly Readonly<{ ru: string; count: number }>[] {
  const counts = new Map<string, number>();
  for (const [code, value] of Object.entries(reasons)) {
    const times = int(value, 1, 1_000_000);
    if (!CODE.test(code) || !times) continue;
    const ru = aiAutosendReasonRu(code);
    counts.set(ru, (counts.get(ru) ?? 0) + times);
  }
  return Object.freeze(Array.from(counts, ([ru, count]) => Object.freeze({ ru, count })).sort((left, right) => right.count - left.count));
}

export const AI_AUTOSEND_COPY = Object.freeze({
  title: "Автоответчик",
  pauseBanner: "Автоответчик на паузе",
  resume: "Снять паузу",
  pause: "Поставить на паузу",
  serverOff: "Отправка выключена на сервере",
  serverOffShadow: "Отправка выключена на сервере — «Проверка без отправки» пишет журнал как обычно.",
  serverOffLive: "Отправка выключена на сервере — автоответчик ничего не отправит, пока администратор сервера её не включит.",
  enable: "Включить автоответчик",
  disable: "Выключить автоответчик",
  disableConfirm: "Ответы, которые ждут отправки, отменятся.",
  liveConfirm: "Автоответчик начнёт отвечать клиентам в WhatsApp от имени ответственного — ночью, по расписанию.",
  liveConfirmAction: "Отвечать клиентам",
  firstEnable: "Первое включение — «Проверка без отправки»: решения пишутся в журнал, клиентам ничего не уходит.",
  noConsent: AI_ADMIN_CONSENT_REQUIRED_LINE,
  noSendRight: "Включает сотрудник с правом отвечать в WhatsApp — он становится ответственным.",
  conflict: "Настройки изменились — обновите страницу",
  chatToggle: "Автоответчик в этом чате",
  chip: "Ночью отвечает автоответчик",
  transcript: "Автоответчик",
  /** Состояние фразы, а не действие: подтверждают отметкой «Проверено» рядом (как «нужна проверка» в P1). */
  unchecked: "нужна проверка",
  checked: "Проверено",
  nextDay: "след. дня",
  dayOn: "Включён весь день",
  dayOff: "Выключен",
});

/** «→ 09:00 след. дня» у интервала через полночь (275: from ≥ to); иначе пусто. */
export function aiAutosendOvernight(span: AiAutosendSpan): string | null {
  return span.from >= span.to ? `→ ${span.to} ${AI_AUTOSEND_COPY.nextDay}` : null;
}

const TIME_FORMAT = new Intl.DateTimeFormat("ru-RU", { timeZone: PLATFORM_ORGANIZATION_TIMEZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAY_MONTH = new Intl.DateTimeFormat("ru-RU", { timeZone: PLATFORM_ORGANIZATION_TIMEZONE, day: "numeric", month: "long" });
const DAY_LONG = new Intl.DateTimeFormat("ru-RU", { timeZone: PLATFORM_ORGANIZATION_TIMEZONE, weekday: "short", day: "numeric", month: "long" });
const DATE_ONLY = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long" });

export function aiAutosendTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : TIME_FORMAT.format(date);
}
/** «7 октября, 09:00» по Бишкеку (день и время отдельно: ICU разных сред склеивает их по-разному). */
export function aiAutosendDayTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : `${DAY_MONTH.format(date)}, ${TIME_FORMAT.format(date)}`;
}
const SHORT_DATE = new Intl.DateTimeFormat("ru-RU", { timeZone: PLATFORM_ORGANIZATION_TIMEZONE, day: "2-digit", month: "2-digit" });
/** «06.10 03:42» — строка журнала, как время в списке переписок. */
export function aiAutosendShortDayTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : `${SHORT_DATE.format(date)} ${TIME_FORMAT.format(date)}`;
}
/** «пн, 6 октября» — ночь сводки по дате её начала. */
export function aiAutosendNight(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : DAY_LONG.format(date);
}
/** «12 октября» для даты без времени. */
export function aiAutosendDate(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return DATE.test(day) && !Number.isNaN(date.getTime()) ? DATE_ONLY.format(date) : day;
}

/** Строка под заголовком: что идёт сейчас по расписанию. */
export function aiAutosendWindowLine(state: Pick<AiAutosendState, "window">): string {
  const { inside, end, nextStart } = state.window;
  if (inside && end) return `Сейчас интервал автоответчика — до ${aiAutosendDayTime(end)}`;
  if (!inside && nextStart) return `Следующий интервал — с ${aiAutosendDayTime(nextStart)}`;
  return "По расписанию интервалов нет";
}

// ------------------------------------------------------------------ checks

const DIGIT = /\d/u;
// Как ai_autosend_phrase_text_ok (275): ссылки, точка перед 2–4 латинскими буквами, скобки.
const LINK = /(?:https?:|www\.|\.[a-z]{2,4}(?:[^a-z]|$))/iu;
const BRACKETS = /[[\]<>]/u;
const CONTROL = /[\u0000-\u001f\u007f]/u;
export const AI_AUTOSEND_DISCLOSURE_LIMIT = 200;

export type AiAutosendIssue = Readonly<{ field: string; message: string }>;

function phraseIssues(field: string, raw: string, limit: number, day: boolean | null): AiAutosendIssue[] {
  const issues: AiAutosendIssue[] = [];
  const body = raw.trim();
  if (!body) return [{ field, message: "Строка не может быть пустой." }];
  if (Array.from(body).length > limit) issues.push({ field, message: `Не длиннее ${limit} знаков.` });
  if (CONTROL.test(body)) issues.push({ field, message: "Одной строкой, без переносов." });
  if (DIGIT.test(body)) issues.push({ field, message: "Без цифр: день подставляется сам." });
  if (LINK.test(body)) issues.push({ field, message: "Без ссылок и адресов." });
  if (BRACKETS.test(body)) issues.push({ field, message: "Без скобок [ ] и < >." });
  const tokens = body.split(AI_AUTOSEND_DAY_TOKEN).length - 1;
  const strayBraces = /[{}]/u.test(body.replaceAll(AI_AUTOSEND_DAY_TOKEN, ""));
  if (day === true && (tokens !== 1 || strayBraces)) issues.push({ field, message: "Ровно одно {day} — на его место встанет день." });
  if (day !== true && (tokens > 0 || strayBraces)) issues.push({ field, message: "{day} — только во второй фразе." });
  return issues;
}

/**
 * Фразы и строка о помощнике — без пробелов по краям: 275 требует
 * `text = btrim(text)`, а проверка выше смотрит на обрезанный текст. Записывается
 * ровно то, что проверено.
 */
export function aiAutosendTrimmed(settings: AiAutosendSettings): AiAutosendSettings {
  const trim = (phrase: AiAutosendPhrase): AiAutosendPhrase => Object.freeze({ text: phrase.text.trim(), confirmed: phrase.confirmed });
  return Object.freeze({
    ...settings,
    phrases: Object.freeze(Object.fromEntries(AI_AUTOSEND_LANGUAGES.map((language) => [language, Object.freeze({
      tomorrow: trim(settings.phrases[language].tomorrow), day: trim(settings.phrases[language].day),
    })])) as AiAutosendPhrases),
    disclosure: Object.freeze(Object.fromEntries(AI_AUTOSEND_LANGUAGES.map((language) => [language, trim(settings.disclosure[language])])) as AiAutosendDisclosure),
  });
}

/** Ключи настроек 277 (`ai_agent_autosend_save_v1` принимает любое их подмножество). */
export const AI_AUTOSEND_SETTINGS_KEYS = Object.freeze([
  "schedule", "dateOverrides", "workingDays", "delayMinSeconds", "delayMaxSeconds", "limitChatHour", "limitChatNight",
  "limitNumberHour", "phrases", "disclosureEnabled", "disclosure", "liveTestConversationIds",
] as const satisfies readonly (keyof AiAutosendSettings)[]);
/** Списки, которые база хранит множеством (отсортированы и без повторов). */
const SET_KEYS: readonly (keyof AiAutosendSettings)[] = ["workingDays", "liveTestConversationIds"];

/**
 * Запись — только изменённые ключи. Полный набор каждый раз нельзя: 277
 * проверяет список живого теста при КАЖДОЙ записи, где он есть (право
 * отправлять, доступ к чатам), и сотрудник без права отправки не смог бы
 * сохранить даже расписание, пока в списке есть чат. Пустой результат —
 * менять нечего.
 */
export function aiAutosendSettingsPatch(baseline: AiAutosendSettings, settings: AiAutosendSettings): Partial<AiAutosendSettings> {
  const patch: Partial<Record<keyof AiAutosendSettings, unknown>> = {};
  for (const key of AI_AUTOSEND_SETTINGS_KEYS) {
    const shape = (value: unknown) => JSON.stringify(SET_KEYS.includes(key) ? [...new Set(value as readonly (string | number)[])].sort() : value);
    if (shape(baseline[key]) !== shape(settings[key])) patch[key] = settings[key];
  }
  return Object.freeze(patch) as Partial<AiAutosendSettings>;
}

/** Проверка до записи — те же правила, что CHECK базы (275); база всё равно решает сама. */
export function aiAutosendSettingsIssues(settings: AiAutosendSettings): readonly AiAutosendIssue[] {
  const issues: AiAutosendIssue[] = [];
  for (const day of AI_AUTOSEND_DAYS) {
    const spans = settings.schedule[day];
    if (spans.length > AI_AUTOSEND_MAX_SPANS) issues.push({ field: `schedule.${day}`, message: "Не больше двух интервалов в день." });
    spans.forEach((span, index) => {
      if (!TIME.test(span.from) || !TIME.test(span.to)) issues.push({ field: `schedule.${day}.${index}`, message: "Время — ЧЧ:ММ." });
    });
  }
  if (settings.dateOverrides.length > AI_AUTOSEND_MAX_OVERRIDES) issues.push({ field: "dateOverrides", message: "Не больше 50 интервалов дат." });
  settings.dateOverrides.forEach((item, index) => {
    const from = Date.parse(`${item.from}T00:00:00Z`), to = Date.parse(`${item.to}T00:00:00Z`);
    if (!DATE.test(item.from) || !DATE.test(item.to) || !Number.isFinite(from) || !Number.isFinite(to)) {
      issues.push({ field: `dateOverrides.${index}`, message: "Укажите обе даты." });
    } else if (to < from) {
      issues.push({ field: `dateOverrides.${index}`, message: "Конец раньше начала." });
    } else if ((to - from) / 86_400_000 + 1 > AI_AUTOSEND_OVERRIDE_MAX_DAYS) {
      issues.push({ field: `dateOverrides.${index}`, message: "Не длиннее 31 дня." });
    }
  });
  if (settings.workingDays.length === 0) issues.push({ field: "workingDays", message: "Нужен хотя бы один рабочий день." });
  const { min, max } = AI_AUTOSEND_DELAY_RANGE;
  if (!(Number.isSafeInteger(settings.delayMinSeconds) && Number.isSafeInteger(settings.delayMaxSeconds)
    && settings.delayMinSeconds >= min && settings.delayMinSeconds <= settings.delayMaxSeconds && settings.delayMaxSeconds <= max)) {
    issues.push({ field: "delay", message: `От ${min} до ${max} с, «от» не больше «до».` });
  }
  for (const key of AI_AUTOSEND_LIMIT_KEYS) {
    const value = settings[key];
    if (!Number.isSafeInteger(value) || value < 1 || value > AI_AUTOSEND_LIMIT_CEILING[key]) {
      issues.push({ field: key, message: `От 1 до ${AI_AUTOSEND_LIMIT_CEILING[key]}.` });
    }
  }
  for (const language of AI_AUTOSEND_LANGUAGES) {
    issues.push(...phraseIssues(`phrases.${language}.tomorrow`, settings.phrases[language].tomorrow.text, AI_AUTOSEND_PHRASE_LIMIT, false));
    issues.push(...phraseIssues(`phrases.${language}.day`, settings.phrases[language].day.text, AI_AUTOSEND_PHRASE_LIMIT, true));
    issues.push(...phraseIssues(`disclosure.${language}`, settings.disclosure[language].text, AI_AUTOSEND_DISCLOSURE_LIMIT, null));
  }
  if (settings.liveTestConversationIds.length > AI_AUTOSEND_MAX_LIVE_TEST) issues.push({ field: "liveTest", message: "Не больше трёх чатов." });
  return Object.freeze(issues);
}

/** Ссылка на чат из «Продажи → WhatsApp» (или его id) → id диалога; иначе null. */
export function aiAutosendConversationFromLink(value: string): string | null {
  const trimmed = value.trim();
  if (UUID.test(trimmed)) return trimmed.toLowerCase();
  try {
    const url = new URL(trimmed, "https://internal.invalid");
    if (url.pathname !== "/inbox") return null;
    const id = url.searchParams.get("conversation");
    return id && UUID.test(id) ? id.toLowerCase() : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ journal

export const AI_AUTOSEND_STATUSES = Object.freeze([
  "considering", "scheduled", "authorized", "sent", "failed", "unknown", "skipped", "shadow", "cancelled",
] as const);
export type AiAutosendStatus = (typeof AI_AUTOSEND_STATUSES)[number];
export const AI_AUTOSEND_STATUS_LABEL: Readonly<Record<AiAutosendStatus, string>> = Object.freeze({
  considering: "Рассматривается",
  scheduled: "Ждёт отправки",
  authorized: "Отправляется",
  sent: "Отправлено",
  failed: "Не отправлено",
  unknown: "Итог неизвестен",
  skipped: "Пропущено",
  shadow: "Отправил бы",
  cancelled: "Отменено",
});
export const AI_AUTOSEND_STATUS_TONE: Readonly<Record<AiAutosendStatus, "neutral" | "ok" | "warn" | "danger" | "info">> = Object.freeze({
  considering: "neutral", scheduled: "info", authorized: "info", sent: "ok", failed: "danger", unknown: "warn",
  skipped: "neutral", shadow: "info", cancelled: "neutral",
});
/** Фильтры журнала — настоящие ссылки `?status=`; у базы (277) фильтр — один статус. */
export const AI_AUTOSEND_JOURNAL_FILTERS = Object.freeze([
  { key: "all", label: "Все" },
  { key: "sent", label: "Отправлено" },
  { key: "shadow", label: "Отправил бы" },
  { key: "skipped", label: "Пропущено" },
  { key: "failed", label: "Не отправлено" },
] as const);
export type AiAutosendJournalFilter = (typeof AI_AUTOSEND_JOURNAL_FILTERS)[number]["key"];

/** Код исхода отправки (CRM, `ai_autosend_record_v1`) словами журнала. */
export const AI_AUTOSEND_OUTCOME_RU: Readonly<Record<string, string>> = Object.freeze({
  provider_restricted: "WhatsApp ограничил номер (463 или 475)",
  authorization_expired: "Не отправлено: отправка не началась в течение минуты после проверки",
  provider_down: "Не отправлено: сессия WhatsApp не в работе",
  provider_rejected: "WhatsApp отклонил сообщение",
  message_rejected: "WhatsApp отклонил сообщение",
  provider_timeout: "WhatsApp не ответил вовремя — итог проверяется",
  provider_unavailable: "WhatsApp недоступен",
  send_failed: "Не отправлено",
  send_unknown: "Итог отправки неизвестен",
  /** Часть пакета: файла больше нет в хранилище или ссылка на него не выдана. */
  file_unavailable: "Файл недоступен",
  /** Отказы и сбои канала (Wazzup) — слова вместо кода. */
  provider_rate_limited: "Слишком частые сообщения — не принято",
  provider_forbidden: "Нет прав на отправку в этом канале",
  provider_authentication_failed: "Нет доступа к каналу — проверьте подключение",
  provider_network_failure: "Сбой связи — проверьте в чате, дошло ли",
  provider_malformed_response: "Непонятный ответ канала — проверьте в чате, дошло ли",
  provider_message_ambiguous: "Непонятный ответ канала — проверьте в чате, дошло ли",
  configuration_invalid: "Канал не настроен",
  invalid_request: "Канал не принял сообщение",
  /** 277: отправку взяли, но не завершили — сообщение могло и уйти. */
  lease_expired: "Отправка прервалась — проверьте в чате, дошло ли сообщение",
});

/**
 * Почему вместо ответа сказана финальная фраза — код агента (277,
 * `final_reason_code`) словами журнала. Незнакомый код не показывается: «нужен человек».
 */
export const AI_AUTOSEND_FINAL_REASON_RU: Readonly<Record<string, string>> = Object.freeze({
  qualified: "квалификация собрана",
  intent_payment: "клиент хочет оплатить",
  intent_contract: "клиент хочет оформить договор",
  intent_call: "клиент просит позвонить",
  intent_human: "клиент просит менеджера",
  intent_complaint: "жалоба или возврат",
  intent_partnership: "похоже на сотрудничество",
  plan_failed: "ИИ-модель не ответила",
  payment_words: "в сообщении клиента слова об оплате или обещаниях",
  no_sources: "нет разрешённых материалов по вопросу",
  not_covered: "материалы не отвечают на вопрос",
  commitment: "в ответе было обещание, гарантия или «бесплатно»",
  source_numbers: "ответ ссылался на несуществующий источник",
  leak: "ответ раскрывал внутренние сведения",
  coverage: "в ответе были неподтверждённые утверждения",
  meaning: "утверждение не подтверждено источником",
  unverified: "в источнике непроверенное число",
  unsupported: "ответ не подтверждён материалами",
  figures: "число из ответа не найдено в источнике",
  patterns: "стоп-слова, ссылки или пометки в ответе",
  length: "ответ длиннее 1000 символов",
  empty: "пустой ответ",
});

export type AiAutosendJournalRow = Readonly<{
  id: string;
  /** Когда решение записано. */
  at: string;
  conversationId: string;
  /** Имя чата — из чтения диалога CRM; null — чат смотрящему не виден. */
  conversationTitle: string | null;
  status: AiAutosendStatus;
  mode: "live" | "shadow" | "live_test";
  kind: "answer" | "final_phrase" | null;
  reasonRu: string | null;
  outcomeCode: string | null;
  /** Почему сказана финальная фраза (код агента, 277 `finalReasonCode`); только у `final_phrase`. */
  finalReasonCode: string | null;
  language: AiAutosendLanguage | null;
  /** Текст ответа — только если смотрящий может читать этот чат (277: иначе `textHidden`). */
  text: string | null;
  textHidden: boolean;
  callDate: string | null;
  /** Части пакета, приложенного к ответу (526); без пакета — пусто. */
  parts: readonly AiAutosendJournalPart[];
}>;

const PART_STATUS_LABEL = Object.freeze({
  pending: "Ждёт отправки", authorized: "Отправляется", sent: "Отправлено",
  failed: "Не отправлено", unknown: "Итог неизвестен", skipped: "Не отправлено",
});
const PART_KINDS = Object.freeze(["text", "file", "link"] as const);

export type AiAutosendJournalPart = Readonly<{
  index: number;
  kind: (typeof PART_KINDS)[number];
  name: string | null;
  status: keyof typeof PART_STATUS_LABEL;
  reasonCode: string | null;
  reasonRu: string | null;
}>;

/** Незнакомая часть пропускается: журнал читается и после новых видов и состояний. */
function journalParts(value: unknown): readonly AiAutosendJournalPart[] {
  return Object.freeze((Array.isArray(value) ? value : []).slice(0, 21).flatMap((raw) => {
    if (!isObject(raw)) return [];
    const index = int(raw.index, 1, 21);
    const kind = PART_KINDS.find((item) => item === raw.kind);
    if (!index || !kind || typeof raw.status !== "string" || !Object.hasOwn(PART_STATUS_LABEL, raw.status)) return [];
    return [Object.freeze({
      index, kind, name: text(raw.name, 200), status: raw.status as keyof typeof PART_STATUS_LABEL,
      reasonCode: typeof raw.reasonCode === "string" && CODE.test(raw.reasonCode) ? raw.reasonCode : null,
      reasonRu: text(raw.reasonRu, 300),
    })];
  }));
}

/** Слово состояния части и, если она не ушла, почему. `problem` — то, на что надо посмотреть человеку. */
export function aiAutosendPartState(part: AiAutosendJournalPart): Readonly<{ label: string; reason: string | null; problem: boolean }> {
  const code = part.status === "sent" ? null : part.reasonCode;
  const problem = part.status === "failed" || part.status === "unknown";
  // У кода сбоя без своих слов у базы их тоже нет — на экране был бы сам код; тогда хватает слова состояния.
  const reason = !code ? null : Object.hasOwn(AI_AUTOSEND_OUTCOME_RU, code) ? AI_AUTOSEND_OUTCOME_RU[code]!
    : problem ? null : part.reasonRu;
  return { label: PART_STATUS_LABEL[part.status], reason, problem };
}

export type AiAutosendJournal = Readonly<{
  items: readonly AiAutosendJournalRow[];
  next: Readonly<{ beforeCreatedAt: string; beforeId: string }> | null;
}>;

/** Ответ `ai_agent_autosend_log_v1` (277): `{items, next}`. */
export function normalizeAiAutosendJournal(value: unknown): AiAutosendJournal {
  if (!isObject(value) || !Array.isArray(value.items)) return invalid();
  const next = value.next;
  return Object.freeze({
    items: Object.freeze(value.items.map((raw) => {
      if (!isObject(raw) || !uuid(raw.id) || !uuid(raw.conversationId) || !iso(raw.createdAt)
        || !(AI_AUTOSEND_STATUSES as readonly string[]).includes(String(raw.status))) return invalid();
      const body = typeof raw.text === "string" && raw.text.trim() ? raw.text.slice(0, 1000) : null;
      const kind = raw.kind === "answer" || raw.kind === "final_phrase" ? raw.kind : null;
      return Object.freeze({
        id: uuid(raw.id)!,
        at: iso(raw.createdAt)!,
        conversationId: uuid(raw.conversationId)!,
        conversationTitle: null,
        status: raw.status as AiAutosendStatus,
        mode: raw.mode === "live" || raw.mode === "live_test" ? raw.mode : "shadow",
        kind,
        reasonRu: text(raw.reasonRu, 300),
        outcomeCode: typeof raw.outcomeCode === "string" && CODE.test(raw.outcomeCode) ? raw.outcomeCode : null,
        finalReasonCode: kind === "final_phrase" && typeof raw.finalReasonCode === "string" && CODE.test(raw.finalReasonCode)
          ? raw.finalReasonCode : null,
        language: (AI_AUTOSEND_LANGUAGES as readonly string[]).includes(String(raw.language)) ? raw.language as AiAutosendLanguage : null,
        text: body,
        textHidden: raw.textHidden === true && body === null,
        callDate: typeof raw.callDate === "string" && DATE.test(raw.callDate) ? raw.callDate : null,
        parts: journalParts(raw.parts),
      });
    })),
    next: isObject(next) && iso(next.beforeCreatedAt) && uuid(next.beforeId)
      ? Object.freeze({ beforeCreatedAt: iso(next.beforeCreatedAt)!, beforeId: uuid(next.beforeId)! })
      : null,
  });
}

/** Строка причины у решения журнала: причина базы или исход отправки. */
export function aiAutosendJournalReason(row: Pick<AiAutosendJournalRow, "reasonRu" | "outcomeCode" | "status">): string | null {
  if (row.reasonRu) return row.reasonRu;
  if (row.outcomeCode && (row.status === "failed" || row.status === "unknown")) {
    return AI_AUTOSEND_OUTCOME_RU[row.outcomeCode] ?? (row.status === "failed" ? "Не отправлено" : "Итог отправки неизвестен");
  }
  return null;
}

/** «Вместо ответа: клиент хочет оплатить» — у финальной фразы, если агент назвал причину. */
export function aiAutosendJournalFinalReason(row: Pick<AiAutosendJournalRow, "kind" | "finalReasonCode">): string | null {
  if (row.kind !== "final_phrase" || !row.finalReasonCode) return null;
  const code = row.finalReasonCode;
  return `Вместо ответа: ${Object.hasOwn(AI_AUTOSEND_FINAL_REASON_RU, code) ? AI_AUTOSEND_FINAL_REASON_RU[code] : "нужен человек"}`;
}

// ------------------------------------------------------------------ summary

/** Ответы квалификации (§11) в сводке — ключи базы (275) и подписи. */
export const AI_AUTOSEND_QUALIFICATION = Object.freeze([
  ["country", "Страна"], ["level", "Уровень"], ["timing", "Сроки"], ["budget", "Бюджет"],
  ["grade_or_age", "Класс или возраст"], ["city", "Город"], ["call_time", "Удобное время звонка"],
] as const);
export type AiAutosendQualificationKey = (typeof AI_AUTOSEND_QUALIFICATION)[number][0];

export type AiAutosendSummaryItem = Readonly<{
  /** null — чат смотрящему не виден (277 отдаёт `hidden` без id, имени и квалификации). */
  conversationId: string | null;
  conversationTitle: string | null;
  hidden: boolean;
  considered: number;
  answered: number;
  finalPhrase: boolean;
  reasons: readonly Readonly<{ ru: string; count: number }>[];
  /** День звонка из финальной фразы (YYYY-MM-DD) и задача «Позвонить клиенту». */
  callDate: string | null;
  taskId: string | null;
  taskSkipped: boolean;
  qualification: Readonly<Partial<Record<AiAutosendQualificationKey, string>>>;
  /** Части пакетов к отправленным ответам этого чата за ночь; null — пакета не было. */
  package: Readonly<{ sent: number; total: number }> | null;
  /** Ответ, о котором должен знать человек: не отправился или неизвестно, дошёл ли. */
  delivery: "failed" | "unknown" | null;
}>;

export type AiAutosendSummary = Readonly<{
  id: string;
  intervalStart: string;
  intervalEnd: string;
  /** Ночь проверки: ни одного решения живого режима. */
  shadow: boolean;
  ready: boolean;
  counts: Readonly<{ conversations: number; considered: number; answered: number; finalPhrases: number }>;
  items: readonly AiAutosendSummaryItem[];
}>;

export type AiAutosendSummaryRead = Readonly<{ summary: AiAutosendSummary | null; shadowNights: number }>;

const count = (value: unknown) => int(value, 0, 1_000_000) ?? 0;

function summaryPackage(value: unknown): AiAutosendSummaryItem["package"] {
  if (!isObject(value)) return null;
  const total = int(value.total, 1, 1_000_000);
  const sent = int(value.sent, 0, 1_000_000);
  return total !== null && sent !== null && sent <= total ? Object.freeze({ sent, total }) : null;
}

/** Ответ `ai_agent_autosend_summary_v1` (277): `{summary, shadowNights}`; сводки ещё нет — `summary: null`. */
export function normalizeAiAutosendSummary(value: unknown): AiAutosendSummaryRead {
  if (!isObject(value)) return invalid();
  const raw = value.summary;
  const shadowNights = count(value.shadowNights);
  if (raw === null || raw === undefined) return Object.freeze({ summary: null, shadowNights });
  if (!isObject(raw) || !uuid(raw.id) || !iso(raw.intervalStart) || !iso(raw.intervalEnd) || !Array.isArray(raw.items)) return invalid();
  const counts = isObject(raw.counts) ? raw.counts : {};
  return Object.freeze({
    shadowNights,
    summary: Object.freeze({
      id: uuid(raw.id)!,
      intervalStart: iso(raw.intervalStart)!,
      intervalEnd: iso(raw.intervalEnd)!,
      shadow: raw.shadowNight === true,
      ready: raw.status === "ready",
      counts: Object.freeze({
        conversations: count(counts.conversations), considered: count(counts.considered),
        answered: count(counts.answered), finalPhrases: count(counts.finalPhrases),
      }),
      items: Object.freeze(raw.items.map((item) => {
        if (!isObject(item)) return invalid();
        const hidden = item.hidden === true;
        const qualification = !hidden && isObject(item.qualification) ? item.qualification : {};
        const reasons = isObject(item.reasons) ? item.reasons : {};
        const statuses = isObject(item.statuses) ? item.statuses : {};
        return Object.freeze({
          conversationId: hidden ? null : uuid(item.conversationId) ?? invalid(),
          conversationTitle: null,
          hidden,
          considered: count(item.considered),
          answered: count(item.answered),
          finalPhrase: item.finalPhrase === true,
          reasons: reasonCounts(reasons),
          callDate: !hidden && typeof item.callDate === "string" && DATE.test(item.callDate) ? item.callDate : null,
          taskId: hidden ? null : uuid(item.taskId),
          taskSkipped: !hidden && item.taskSkipped === true,
          qualification: Object.freeze(Object.fromEntries(AI_AUTOSEND_QUALIFICATION.flatMap(([key]) => {
            const answer = text(qualification[key], 140);
            return answer ? [[key, answer]] : [];
          }))),
          package: summaryPackage(item.package),
          delivery: count(statuses.failed) > 0 ? "failed" as const : count(statuses.unknown) > 0 ? "unknown" as const : null,
        });
      })),
    }),
  });
}

// ------------------------------------------------------------------ chat

/** Состояние чата для окна ИИ и шапки (`GET …/conversations/[id]/autosend`, 277 `ai_agent_autosend_conversation_v1`). */
export type AiAutosendChat = Readonly<{
  enabled: boolean;
  mode: AiAutosendMode;
  paused: boolean;
  excluded: boolean;
  /** Чат в списке живого теста: в «Проверке без отправки» отвечает по-настоящему. */
  liveTest: boolean;
  /** Финальная фраза в этом интервале уже сказана — до утра чат молчит. */
  handedOff: boolean;
}>;

export function normalizeAiAutosendChat(value: unknown): AiAutosendChat {
  if (!isObject(value) || typeof value.enabled !== "boolean" || typeof value.excluded !== "boolean"
    || (value.mode !== "live" && value.mode !== "shadow" && value.mode !== "live_test")) return invalid();
  const mode: AiAutosendMode = !value.enabled ? "off" : value.mode === "live" ? "live" : "shadow";
  return Object.freeze({
    enabled: value.enabled,
    mode,
    paused: value.paused === true,
    excluded: value.excluded,
    liveTest: value.mode === "live_test",
    handedOff: value.handedOff === true,
  });
}

/** Тот же вид в ответе маршрута CRM (`{chat, serverOn}`): уже нормализован — проверяется строго ещё раз. */
export function normalizeAiAutosendChatView(value: unknown): AiAutosendChat {
  if (!isObject(value) || typeof value.enabled !== "boolean" || typeof value.excluded !== "boolean" || typeof value.paused !== "boolean"
    || typeof value.liveTest !== "boolean" || typeof value.handedOff !== "boolean"
    || (value.mode !== "off" && value.mode !== "shadow" && value.mode !== "live")
    || (value.enabled !== (value.mode !== "off"))) return invalid();
  return Object.freeze({
    enabled: value.enabled, mode: value.mode, paused: value.paused, excluded: value.excluded,
    liveTest: value.liveTest && value.mode === "shadow", handedOff: value.handedOff,
  });
}

/** Ответит ли автоответчик в этом чате ночью по-настоящему (для чипа в шапке). */
export function aiAutosendAnswersHere(chat: AiAutosendChat, serverOn: boolean): boolean {
  return serverOn && chat.enabled && !chat.paused && !chat.excluded && (chat.mode === "live" || chat.liveTest);
}

/**
 * Строка под переключателем «Автоответчик в этом чате». `studentAiAllowed: false` (окно ИИ знает это из чтения
 * сохранённого ответа, миграция 320) — первое слово: база пропускает такой чат с `ai_consent_missing`, и строка
 * «Ночью отвечает ...» была бы неправдой рядом с «Студент не дал согласия».
 */
export function aiAutosendChatLine(chat: AiAutosendChat, serverOn: boolean, studentAiAllowed = true): string {
  if (!studentAiAllowed) return AI_CONSENT_MISSING_AUTOSEND_LINE;
  if (chat.excluded) return "Чат исключён — автоответчик сюда не пишет.";
  if (chat.paused) return "Автоответчик на паузе.";
  if (chat.mode === "shadow" && !chat.liveTest) return "Проверка без отправки — клиенту ничего не уходит.";
  if (!serverOn) return "Отправка выключена на сервере.";
  if (chat.handedOff) return "Финальная фраза сказана — до утра молчит.";
  return chat.liveTest ? "Живой тест: ночью отвечает по-настоящему." : "Ночью отвечает по расписанию.";
}
