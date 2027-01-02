/**
 * «ИИ-агент» P1 (docs/archive/plans/2026-10-06-ai-agent-plan.md §6, §10, §12): чистый
 * контракт окна ИИ в чате продаж и раздела «ИИ-агент» без React и без сервера.
 * Его читают маршруты CRM, клиентское окно, серверные страницы и Node-тесты.
 *
 * Что окно показывает, решает база: сохранённый ответ и его актуальность —
 * `platform.ai_agent_answer_current_v1` (источники — из ai_chunks /
 * ai_documents, миграция 270), вставка — `ai_agent_answer_insert_v1` (409 —
 * ответ устарел). Поток SSE агента — только живой предпросмотр: вставляется
 * всегда проверенный сохранённый текст.
 */
import { AI_CONSENT_MISSING_CHAT_LINE, AI_CONSENT_MISSING_CODE } from "../ai-agents/consent.ts";
import { AI_AGENTS_OFF_CODE, AI_AGENTS_OFF_LINE } from "../ai-agents/power.ts";
import { AI_CHANNEL_OFF_CODE, AI_CHANNEL_OFF_TEXT } from "../ai-agents/channels.ts";
import { PLATFORM_ORGANIZATION_TIMEZONE } from "../platform-organization-time.ts";
import { AI_AUTOSEND_JOURNAL_FILTERS, type AiAutosendJournalFilter } from "./ai-agent-autosend.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export type AiAudience = "client" | "internal";
export type AiIntent = "reply" | "followup";
export type AiLanguage = "ru" | "ky" | "en";

/** Откуда источник: фрагмент материалов, факт компании или вуз каталога (два последних — поиск помощника, миграция 532). */
export type AiSourceKind = "document" | "fact" | "university";

/** Строка источника: фрагмент материалов — из базы (270), факт и вуз — из сохранённого ответа. */
export type AiSource = Readonly<{
  kind: AiSourceKind;
  /** Когда проверены факт или цены вуза, `YYYY-MM-DD`. */
  checkedOn: string | null;
  n: number | null;
  chunkId: number | null;
  documentId: string | null;
  title: string | null;
  audience: AiAudience | null;
  pageFrom: number | null;
  pageTo: number | null;
  sheetName: string | null;
  sectionPath: string;
  quote: string | null;
  /** Документ ещё действует (готов или на сверке, не заменён). */
  live: boolean;
  /** Фрагмента больше нет: документ удалён. */
  missing: boolean;
  /** На страницах фрагмента открыты пункты «Листа сверки». */
  unverified: boolean;
  unverifiedValues: readonly string[];
}>;

export type AiCitation = Readonly<{ n: number; chunkId: number }>;
export type AiReplyCitation = Readonly<{ n: number; start: number; end: number }>;

/** Что известно о клиенте: постоянный код поля и значение из переписки или «Данных продажи». */
export type AiProfileItem = Readonly<{ key: string; value: string }>;
/** Готовый пакет быстрых ответов, который помощник советует отправить. */
export type AiSuggestedPackage = Readonly<{ id: string; title: string }>;

export type AiAnswerResult = Readonly<{
  reply: string;
  reason: string;
  question: string;
  language: AiLanguage | null;
  citations: readonly AiCitation[];
  replyCitations: readonly AiReplyCitation[];
  sources: readonly AiSource[];
  warnings: readonly string[];
  /** Подсказка сотруднику, клиенту не показывается; у ответов до миграции 532 пусто. */
  nextStep: string;
  package: AiSuggestedPackage | null;
  profile: readonly AiProfileItem[];
  /** Почему чат похож на предложение сотрудничества, а не на запрос поступающего; пусто — не похож. Только подсказка. */
  partnership: string;
}>;

export type AiSavedAnswer = Readonly<{
  answerId: string;
  status: "pending" | "ready" | "failed" | "superseded";
  intent: AiIntent;
  current: boolean;
  result: AiAnswerResult | null;
  errorCode: string | null;
  createdAt: string;
  insertedAt: string | null;
}>;

export type AiAnswerView = Readonly<{
  answer: AiSavedAnswer | null;
  latestInboundMessageId: string | null;
  lastMessageDirection: "inbound" | "outbound" | null;
  consentRecorded: boolean;
  /**
   * Студент чата разрешил ИИ-помощников или в чате нет студента с кабинетом (миграция 320, `ai_agent_conversation_ai_allowed`).
   * Ложь - окно не просит билет и говорит причину; сохранённый ответ в таком случае база не отдаёт. Нет ключа (база без
   * 320) - истина: окно ведёт себя как раньше, а запрет всё равно держит билет.
   */
  studentAiAllowed: boolean;
}>;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max = 20_000): string => (typeof value === "string" ? value.slice(0, max) : "");
const nullableText = (value: unknown, max = 20_000): string | null => (typeof value === "string" ? value.slice(0, max) : null);
const smallInt = (value: unknown, max: number): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null;
const uuidOrNull = (value: unknown): string | null => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null);

export class AiAgentShapeError extends Error {
  constructor() {
    super("ai_agent_shape_invalid");
    this.name = "AiAgentShapeError";
  }
}
const invalid = (): never => { throw new AiAgentShapeError(); };

/** Строка источника из базы (270): окно чата и Лаборатория (P2) читают одну форму. */
export function normalizeSource(value: unknown): AiSource | null {
  if (!isObject(value)) return null;
  const audience = value.audience === "client" || value.audience === "internal" ? value.audience : null;
  const missing = value.missing === true;
  return Object.freeze({
    kind: "document" as const,
    checkedOn: null,
    n: smallInt(value.n, 999),
    chunkId: smallInt(value.chunk_id, Number.MAX_SAFE_INTEGER),
    documentId: uuidOrNull(value.document_id),
    title: missing ? null : nullableText(value.title, 240),
    audience: missing ? null : audience,
    pageFrom: smallInt(value.page_from, 300),
    pageTo: smallInt(value.page_to, 300),
    sheetName: nullableText(value.sheet_name, 200),
    sectionPath: text(value.section_path, 1000),
    quote: missing ? null : nullableText(value.quote, 4000),
    live: value.live === true,
    missing,
    unverified: value.unverified === true,
    unverifiedValues: Object.freeze(Array.isArray(value.unverified_values)
      ? value.unverified_values.filter((item): item is string => typeof item === "string").slice(0, 20).map((item) => item.slice(0, 100))
      : []),
  });
}

/** Факт или вуз из `lookups` ответа: тот же вид, что у источника; чужая строка пропускается. */
function normalizeLookup(value: unknown): AiSource | null {
  if (!isObject(value) || (value.kind !== "fact" && value.kind !== "university")) return null;
  const n = smallInt(value.n, 999);
  if (n === null || (value.audience !== "client" && value.audience !== "internal")) return null;
  return Object.freeze({
    kind: value.kind,
    checkedOn: typeof value.checked_on === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value.checked_on) ? value.checked_on : null,
    n, chunkId: null, documentId: null, title: nullableText(value.title, 240), audience: value.audience,
    pageFrom: null, pageTo: null, sheetName: null, sectionPath: "", quote: nullableText(value.quote, 4000),
    live: true, missing: false, unverified: false, unverifiedValues: Object.freeze([]),
  });
}

function normalizePackage(value: unknown): AiSuggestedPackage | null {
  const id = isObject(value) ? uuidOrNull(value.id) : null;
  const title = isObject(value) ? text(value.title, 240).trim() : "";
  return id && title ? Object.freeze({ id, title }) : null;
}

/** Результат ответа (`result` в 269/270): так же хранит ответ Лаборатории (P2, 273). */
export function normalizeResult(value: unknown): AiAnswerResult | null {
  if (!isObject(value) || typeof value.reply !== "string") return null;
  const language = value.language === "ru" || value.language === "ky" || value.language === "en" ? value.language : null;
  const citations = Array.isArray(value.citations) ? value.citations.flatMap((item) => {
    if (!isObject(item)) return [];
    const n = smallInt(item.n, 999), chunkId = smallInt(item.chunk_id, Number.MAX_SAFE_INTEGER);
    return n !== null && chunkId !== null ? [Object.freeze({ n, chunkId })] : [];
  }) : [];
  const replyCitations = Array.isArray(value.reply_citations) ? value.reply_citations.flatMap((item) => {
    if (!isObject(item)) return [];
    const n = smallInt(item.n, 999), start = smallInt(item.start, 20_000), end = smallInt(item.end, 20_000);
    return n !== null && start !== null && end !== null && end >= start ? [Object.freeze({ n, start, end })] : [];
  }) : [];
  return Object.freeze({
    reply: value.reply.slice(0, 8000),
    reason: text(value.reason, 4000),
    question: text(value.question, 2000),
    language,
    citations: Object.freeze(citations),
    replyCitations: Object.freeze(replyCitations),
    sources: Object.freeze([
      ...(Array.isArray(value.sources) ? value.sources : []).map(normalizeSource),
      ...(Array.isArray(value.lookups) ? value.lookups : []).map(normalizeLookup),
    ].filter((item): item is AiSource => item !== null).sort((left, right) => (left.n ?? 1000) - (right.n ?? 1000)).slice(0, 30)),
    warnings: Object.freeze((Array.isArray(value.warnings) ? value.warnings : []).filter((item): item is string => typeof item === "string").slice(0, 6).map((item) => item.slice(0, 200))),
    nextStep: text(value.next_step, 600).trim(),
    package: normalizePackage(value.package),
    profile: Object.freeze((Array.isArray(value.profile) ? value.profile : []).flatMap((item): AiProfileItem[] => {
      const key = isObject(item) ? text(item.key, 40) : "", shown = isObject(item) ? text(item.value, 300).trim() : "";
      return key && shown ? [Object.freeze({ key, value: shown })] : [];
    }).slice(0, 24)),
    partnership: isObject(value.partnership) ? text(value.partnership.reason, 200).trim() : "",
  });
}

/** Ответ `ai_agent_answer_current_v1`; чужая форма — ошибка, а не пустое окно. */
export function normalizeAiAnswerView(value: unknown): AiAnswerView {
  if (!isObject(value) || typeof value.consentRecorded !== "boolean") return invalid();
  const direction = value.lastMessageDirection === "inbound" || value.lastMessageDirection === "outbound" ? value.lastMessageDirection : null;
  if (value.lastMessageDirection !== null && value.lastMessageDirection !== undefined && direction === null) return invalid();
  let answer: AiSavedAnswer | null = null;
  if (value.answer !== null && value.answer !== undefined) {
    const raw = value.answer;
    if (!isObject(raw)) return invalid();
    const answerId = uuidOrNull(raw.answerId);
    const status = raw.status === "pending" || raw.status === "ready" || raw.status === "failed" || raw.status === "superseded" ? raw.status : null;
    const intent = raw.intent === "reply" || raw.intent === "followup" ? raw.intent : null;
    if (!answerId || !status || !intent || typeof raw.current !== "boolean" || typeof raw.createdAt !== "string") return invalid();
    const result = status === "ready" ? normalizeResult(raw.result) : null;
    if (status === "ready" && result === null) return invalid();
    answer = Object.freeze({
      answerId, status, intent, current: raw.current && status === "ready", result,
      errorCode: typeof raw.errorCode === "string" ? raw.errorCode.slice(0, 64) : null,
      createdAt: raw.createdAt,
      insertedAt: typeof raw.insertedAt === "string" ? raw.insertedAt : null,
    });
  }
  return Object.freeze({
    answer,
    latestInboundMessageId: uuidOrNull(value.latestInboundMessageId),
    lastMessageDirection: direction,
    consentRecorded: value.consentRecorded,
    studentAiAllowed: value.studentAiAllowed !== false,
  });
}

// ------------------------------------------------------------------ SSE

export type AiStreamEvent =
  | Readonly<{ type: "status"; stage: "searching" | "writing" }>
  | Readonly<{ type: "sources"; count: number }>
  | Readonly<{ type: "delta"; text: string }>
  | Readonly<{ type: "final"; answerId: string | null }>
  | Readonly<{ type: "error"; code: string; message: string | null; status: number }>;

/**
 * Разбор потока `text/event-stream` по кадрам: `event:`/`data:`, пустая строка
 * завершает кадр, `: ping` — комментарий. Кадр, разорванный между кусками,
 * ждёт продолжения.
 */
export function createSseDecoder(): (chunk: string) => Array<Readonly<{ event: string; data: string }>> {
  let buffer = "";
  return (chunk) => {
    buffer += chunk.replace(/\r\n?/gu, "\n");
    const frames: Array<Readonly<{ event: string; data: string }>> = [];
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const raw = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of raw.split("\n")) {
        if (line === "" || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const content = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /u, "");
        if (field === "event") event = content;
        else if (field === "data") data.push(content);
      }
      if (data.length > 0) frames.push(Object.freeze({ event, data: data.join("\n") }));
      boundary = buffer.indexOf("\n\n");
    }
    if (buffer.length > 262_144) buffer = "";
    return frames;
  };
}

/** Кадр агента (§6.3) → событие окна; чужой кадр — null. */
export function parseAiStreamEvent(event: string, data: string): AiStreamEvent | null {
  let payload: unknown;
  try { payload = JSON.parse(data); } catch { return null; }
  if (!isObject(payload)) return null;
  if (event === "status") {
    return payload.stage === "searching" || payload.stage === "writing" ? { type: "status", stage: payload.stage } : null;
  }
  if (event === "sources") {
    const count = smallInt(payload.count, 999);
    return count === null ? null : { type: "sources", count };
  }
  if (event === "delta") return typeof payload.text === "string" ? { type: "delta", text: payload.text.slice(0, 8000) } : null;
  if (event === "final") {
    const answer = isObject(payload.answer) ? payload.answer : null;
    return { type: "final", answerId: uuidOrNull(answer?.answer_id) };
  }
  if (event === "error") {
    const code = typeof payload.code === "string" && /^[a-z][a-z0-9_]{0,63}$/u.test(payload.code) ? payload.code : "unavailable";
    const status = smallInt(payload.status, 599) ?? 503;
    const message = typeof payload.message_ru === "string" && payload.message_ru.trim() && payload.message_ru.length <= 300
      ? payload.message_ru.trim() : null;
    return { type: "error", code, message, status };
  }
  return null;
}

// ------------------------------------------------------------------ copy

/**
 * Честные состояния окна (§6.8). Известный код — наш текст; незнакомый —
 * короткий текст агента, если он есть, иначе общий.
 */
export const AI_ERROR_COPY: Readonly<Record<string, string>> = Object.freeze({
  ai_agent_off: "ИИ-агент не подключён к CRM — подключает администратор.",
  consent_required: "ИИ-агента включает администратор в разделе «Помощник в чате ОП».",
  agent_unavailable: "ИИ-агент сейчас недоступен.",
  rate_limited: "Слишком много запросов. Подождите минуту.",
  budget_exhausted: "Месячный лимит расходов на ИИ исчерпан. Его можно поднять в «Расходах».",
  // Текст агента (errors.py): лимит поднимать бесполезно — сменить модель или цены.
  model_unpriced: "Модель без цены — выберите модель в настройках или обновите цены.",
  gemini_billing: "Закончился оплаченный баланс Gemini. Пополните его в Google Cloud.",
  claude_billing: "Закончился оплаченный баланс Claude. Пополните его в Claude Console.",
  claude_auth: "Claude не принял ключ EVO — проверьте ключ на сервере.",
  gemini_quota_day: "Дневной лимит запросов к модели исчерпан.",
  stale_answer: "Переписка изменилась. Обновите ответ перед использованием.",
  forbidden: "Помощник недоступен в этом чате.",
  // Миграция 320: студент чата не разрешил ИИ-помощников. Тот же текст в окне и в блоке «Что ИИ знает о клиенте».
  [AI_CONSENT_MISSING_CODE]: AI_CONSENT_MISSING_CHAT_LINE,
  [AI_AGENTS_OFF_CODE]: AI_AGENTS_OFF_LINE,
  [AI_CHANNEL_OFF_CODE]: AI_CHANNEL_OFF_TEXT,
  preview: "В просмотре роли помощник не вызывается.",
  invalid_request: "Не удалось подготовить ответ. Обновите страницу.",
  unavailable: "Не удалось подготовить ответ. Повторите.",
});

export function aiErrorCopy(code: string, agentMessage: string | null = null): string {
  return AI_ERROR_COPY[code] ?? agentMessage ?? AI_ERROR_COPY.unavailable;
}

/**
 * Состояния, которые снимает только администратор: окно показывает, что сделать,
 * а не ошибку с «Повторить». `model_unpriced` (агент, HTTP 402) — не
 * `budget_exhausted`: у модели из настроек нет цены на сегодня, поднять лимит не поможет.
 */
export const AI_BLOCKED_CODES = Object.freeze(["ai_agent_off", "consent_required", AI_CONSENT_MISSING_CODE, AI_AGENTS_OFF_CODE, AI_CHANNEL_OFF_CODE, "forbidden", "preview", "model_unpriced"] as const);
export type AiBlockedCode = (typeof AI_BLOCKED_CODES)[number];
export function aiErrorBlocked(code: string): code is AiBlockedCode {
  return (AI_BLOCKED_CODES as readonly string[]).includes(code);
}

/** Ошибки, после которых «Повторить» имеет смысл сразу. */
export function aiErrorRetryable(code: string): boolean {
  return !aiErrorBlocked(code)
    && !["gemini_billing", "claude_billing", "claude_auth", "gemini_quota_day", "budget_exhausted"].includes(code);
}

/**
 * Окно ИИ в чате (решение владельца 08.10.2026, «давай без этого»): когда
 * помощник недоступен, окно говорит «Помощник сейчас недоступен» и одну
 * строку причины — без ссылок на согласие, лимит и расходы и без «Попробовать
 * снова». Сюда же лимит, баланс и дневная квота: повтор им не поможет.
 * Тексты раздела «ИИ-агент» (`AI_ERROR_COPY`) не меняются.
 */
export const AI_WINDOW_UNAVAILABLE: Readonly<Record<string, string>> = Object.freeze({
  ai_agent_off: "ИИ-агент не подключён к CRM.",
  consent_required: "ИИ-агент выключен в CRM.",
  // Миграция 320: причина названа прямо - студент не разрешил, а не «ошибка» и не «выключено».
  [AI_CONSENT_MISSING_CODE]: AI_CONSENT_MISSING_CHAT_LINE,
  [AI_AGENTS_OFF_CODE]: "ИИ-агенты выключены.",
  [AI_CHANNEL_OFF_CODE]: AI_CHANNEL_OFF_TEXT,
  forbidden: "Помощник недоступен в этом чате.",
  preview: "В просмотре роли помощник не вызывается.",
  model_unpriced: "У выбранной модели нет цены.",
  budget_exhausted: "Месячный лимит расходов на ИИ исчерпан.",
  gemini_billing: "Закончился оплаченный баланс Gemini.",
  claude_billing: "Закончился оплаченный баланс Claude.",
  claude_auth: "Claude не принял ключ EVO.",
  gemini_quota_day: "Дневной лимит запросов к модели исчерпан.",
});

/** Причина недоступности для окна или null — тогда это ошибка с повтором. */
export function aiWindowUnavailable(code: string): string | null {
  return AI_WINDOW_UNAVAILABLE[code] ?? null;
}

/**
 * Строка причины под «Не удалось подготовить ответ»: тот же текст, что
 * `aiErrorCopy`, без повтора заголовка; «Повторите.» не пишется — рядом
 * кнопка «Попробовать снова». Нечего добавить — null.
 */
export function aiWindowErrorReason(code: string, agentMessage: string | null = null): string | null {
  const reason = aiErrorCopy(code, agentMessage)
    .replace(/^Не удалось подготовить ответ\.\s*/u, "")
    .replace(/^Повторите\.$/u, "")
    .trim();
  return reason || null;
}

/** «1 источник», «3 источника», «5 источников». */
export function sourcesWord(count: number): string {
  const mod10 = count % 10, mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} источник`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} источника`;
  return `${count} источников`;
}

/** Где в документе: «стр. 3», «стр. 3–4», «лист «Тарифы»». */
export function sourcePlace(source: Pick<AiSource, "pageFrom" | "pageTo" | "sheetName">): string | null {
  if (source.sheetName) return `лист «${source.sheetName}»`;
  if (source.pageFrom === null) return null;
  return source.pageTo !== null && source.pageTo !== source.pageFrom
    ? `стр. ${source.pageFrom}–${source.pageTo}` : `стр. ${source.pageFrom}`;
}

/** Подписи полей анкеты помощника; коды задаёт агент (`planner.PROFILE_KEYS`) и миграция 532. Порядок — порядок на экране. */
const AI_PROFILE_LABELS: ReadonlyMap<string, string> = new Map([
  ["who", "Кто пишет"], ["age", "Возраст"], ["education", "Образование"], ["grade", "Класс или курс"], ["school", "Школа"], ["marks", "Оценки"],
  ["language_level", "Уровень языка"], ["hsk", "HSK"], ["certificates", "Сертификаты"], ["city", "Город"], ["countries", "Страны"],
  ["universities", "Вузы"], ["study_level", "Куда поступает"], ["field", "Специальность"], ["intake", "Когда"], ["intake_year", "Год поступления"],
  ["intake_season", "Сезон"], ["budget", "Бюджет"], ["scholarship", "Грант"], ["parents", "Родители"], ["concerns", "Что смущает"],
]);

/** Строки «Что известно о клиенте»; незнакомый код не показывается. */
export function aiProfileRows(profile: readonly AiProfileItem[]): readonly Readonly<{ key: string; label: string; value: string }>[] {
  const values = new Map(profile.map((item) => [item.key, item.value]));
  return [...AI_PROFILE_LABELS].flatMap(([key, label]) => {
    const value = values.get(key);
    return value ? [{ key, label, value }] : [];
  });
}

export type ReplySegment = Readonly<{ text: string; marks: readonly number[] }>;

/**
 * Текст ответа с номерами источников (§6.4): `reply_citations` агента — отрезки
 * в знаках (кодовых точках) ответа; номер ставится после отрезка и только если
 * ведёт на клиентский источник ответа. Без отрезков — текст одним куском.
 */
export function replySegments(result: Pick<AiAnswerResult, "reply" | "replyCitations" | "citations" | "sources">): readonly ReplySegment[] {
  const chars = Array.from(result.reply);
  const cited = new Set(result.citations.map((item) => item.n));
  // Факт и вуз в `citations` не входят: там только фрагменты материалов, их номера сверяет база.
  const allowed = new Set(result.sources.flatMap((source) =>
    source.n !== null && source.audience === "client" && !source.missing && (source.kind !== "document" || cited.has(source.n)) ? [source.n] : []));
  const marksAt = new Map<number, number[]>();
  for (const citation of result.replyCitations) {
    if (!allowed.has(citation.n)) continue;
    const at = Math.min(Math.max(citation.end, 0), chars.length);
    const list = marksAt.get(at) ?? [];
    if (!list.includes(citation.n)) list.push(citation.n);
    marksAt.set(at, list);
  }
  const segments: ReplySegment[] = [];
  let from = 0;
  for (const at of [...marksAt.keys()].sort((left, right) => left - right)) {
    segments.push({ text: chars.slice(from, at).join(""), marks: Object.freeze(marksAt.get(at)!.sort((a, b) => a - b)) });
    from = at;
  }
  if (from < chars.length || segments.length === 0) segments.push({ text: chars.slice(from).join(""), marks: Object.freeze([]) });
  return Object.freeze(segments);
}

/**
 * Жёлтые плашки «Проверьте факты» (§6.4): что сказала проверка агента, и —
 * по строкам из базы — нет ни одного клиентского источника.
 */
export function answerWarnings(result: AiAnswerResult): readonly string[] {
  const out = [...result.warnings];
  const clientSources = result.sources.filter((source) => source.audience === "client" && !source.missing);
  if (clientSources.length === 0 && !out.some((item) => item.startsWith("Проверьте факты"))) {
    out.unshift("Проверьте факты — источники не найдены");
  }
  if (result.sources.some((source) => source.audience === "client" && source.unverified)
    && !out.includes("Число в источнике ещё не проверено")) out.push("Число в источнике ещё не проверено");
  return Object.freeze([...new Set(out)]);
}

// ------------------------------------------------------------------ section

/**
 * Подразделы «ИИ-агента» (план §12.2): с P2 — «Лист сверки» и «Лаборатория»
 * между «Информацией для агента» и «Правилами общения»; с P4 — «Автоответчик»
 * после «Расходов». «Диктовка» (позже, Q6) не показывается — без пустых вкладок.
 */
export const AI_AGENT_SECTIONS = Object.freeze([
  { key: "documents", title: "Материалы" },
  { key: "review", title: "Лист сверки" },
  { key: "lab", title: "Лаборатория" },
  { key: "rules", title: "Правила общения" },
  { key: "spend", title: "Расходы" },
  { key: "autosend", title: "Автоответчик" },
] as const);
export type AiAgentSection = (typeof AI_AGENT_SECTIONS)[number]["key"];

export function parseAiAgentSection(value: string | undefined): AiAgentSection | null {
  if (value === undefined) return "documents";
  return AI_AGENT_SECTIONS.some((section) => section.key === value) ? value as AiAgentSection : null;
}
export function aiAgentHref(section: AiAgentSection, params: Readonly<Record<string, string | number | null | undefined>> = {}): string {
  const query = new URLSearchParams();
  if (section !== "documents") query.set("section", section);
  for (const [key, value] of Object.entries(params)) if (value !== null && value !== undefined && value !== "") query.set(key, String(value));
  const search = query.toString();
  return search ? `/ai-agent?${search}` : "/ai-agent";
}

/** «Открытые» — открытые и применяемые (`pending` в 272), «Решённые», «Оставлены как есть». */
export type AiReviewFilter = "open" | "resolved" | "dismissed";

/**
 * Адрес раздела — настоящие ссылки (P2): просмотр документа
 * (`document`, `page`, `chunk`), «Новая версия» (`replace`), фильтр «Листа
 * сверки» (`status`, `document`). Чужой ключ, повтор ключа или ключ не своего
 * подраздела — null (страница отвечает 404), а не тихое «по умолчанию».
 */
export type AiAgentRoute = Readonly<{
  section: AiAgentSection;
  documentId: string | null;
  page: number | null;
  chunkId: number | null;
  replaceId: string | null;
  reviewFilter: AiReviewFilter;
  /**
   * «Автоответчик» (P4): вид `?view=` (настройки, журнал, утренняя сводка),
   * фильтр журнала `?status=` и выбранная ночь `?summary=`. Только у этого
   * подраздела — у остальных ключа нет.
   */
  autosend?: AiAutosendRoute;
}>;

export type AiAutosendView = "settings" | "journal" | "summary";
export type AiAutosendRoute = Readonly<{
  view: AiAutosendView;
  journalFilter: AiAutosendJournalFilter;
  summaryId: string | null;
}>;

const ROUTE_KEYS: Readonly<Record<AiAgentSection, readonly string[]>> = {
  documents: ["document", "page", "chunk", "replace"],
  review: ["status", "document"],
  lab: [],
  rules: [],
  spend: [],
  autosend: ["view", "status", "summary"],
};
const AUTOSEND_FILTERS: readonly string[] = AI_AUTOSEND_JOURNAL_FILTERS.map((filter) => filter.key).filter((key) => key !== "all");
const POSITIVE = /^[1-9]\d{0,14}$/u;

export function parseAiAgentRoute(query: Readonly<Record<string, string | readonly string[] | undefined>>): AiAgentRoute | null {
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (typeof value !== "string") return null;
    values.set(key, value);
  }
  const rawSection = values.get("section");
  const section = parseAiAgentSection(rawSection);
  if (!section) return null;
  for (const key of values.keys()) if (key !== "section" && !ROUTE_KEYS[section].includes(key)) return null;
  const uuid = (key: string): string | null | false => {
    const raw = values.get(key);
    if (raw === undefined) return null;
    return UUID.test(raw) ? raw.toLowerCase() : false;
  };
  const documentId = uuid("document"), replaceId = uuid("replace");
  if (documentId === false || replaceId === false) return null;
  if (section === "autosend") return parseAutosendRoute(values);
  const rawPage = values.get("page"), rawChunk = values.get("chunk"), rawStatus = values.get("status");
  const page = rawPage === undefined ? null : POSITIVE.test(rawPage) && Number(rawPage) <= 300 ? Number(rawPage) : -1;
  const chunkId = rawChunk === undefined ? null : POSITIVE.test(rawChunk) && Number.isSafeInteger(Number(rawChunk)) ? Number(rawChunk) : -1;
  if (page === -1 || chunkId === -1) return null;
  if ((page !== null || chunkId !== null) && !documentId) return null;
  if (replaceId && documentId) return null;
  if (rawStatus !== undefined && rawStatus !== "resolved" && rawStatus !== "dismissed") return null;
  return Object.freeze({
    section, documentId, page, chunkId, replaceId,
    reviewFilter: rawStatus === "resolved" || rawStatus === "dismissed" ? rawStatus : "open",
  });
}

/**
 * `?section=autosend[&view=journal&status=…|&view=summary&summary=<uuid>]`.
 * Фильтр — только у журнала, ночь — только у сводки; «Все» и «Настройки» —
 * без ключа (одна ссылка на одно состояние).
 */
function parseAutosendRoute(values: ReadonlyMap<string, string>): AiAgentRoute | null {
  const rawView = values.get("view"), rawStatus = values.get("status"), rawSummary = values.get("summary");
  if (rawView !== undefined && rawView !== "journal" && rawView !== "summary") return null;
  const view: AiAutosendView = rawView ?? "settings";
  if (rawStatus !== undefined && (view !== "journal" || !AUTOSEND_FILTERS.includes(rawStatus))) return null;
  if (rawSummary !== undefined && (view !== "summary" || !UUID.test(rawSummary))) return null;
  return Object.freeze({
    section: "autosend" as const, documentId: null, page: null, chunkId: null, replaceId: null, reviewFilter: "open" as const,
    autosend: Object.freeze({
      view,
      journalFilter: (rawStatus ?? "all") as AiAutosendJournalFilter,
      summaryId: rawSummary ? rawSummary.toLowerCase() : null,
    }),
  });
}

/** Версия текста согласия на передачу текстов поставщикам ИИ (Q4; с 26.12.2026 — Claude и Gemini), её видит журнал. */
export const AI_CONSENT_TEXT_VERSION = "claude-v1-2026-12-26";

export type AiDocumentStatus = "queued" | "processing" | "review" | "ready" | "failed" | "superseded";
export type AiDocument = Readonly<{
  id: string;
  title: string;
  kind: string;
  audience: AiAudience;
  status: AiDocumentStatus;
  stage: string | null;
  progress: number;
  errorCode: string | null;
  source: "upload" | "seed_kb" | "lab";
  sourceNodeVersion: number | null;
  editedInLab: boolean;
  rowVersion: number;
  /** Версия текста (растёт с каждой правкой «Листа сверки» и Лаборатории). */
  docVersion: number;
  /** Эта строка — новая версия документа `replacesId` (P2, 271). */
  replacesId: string | null;
  pageCount: number | null;
  chunkCount: number;
  openReviewCount: number;
  updatedAt: string;
}>;

const DOCUMENT_STATUSES = new Set(["queued", "processing", "review", "ready", "failed", "superseded"]);

/** Строка документа (`ai_document_json`, 269; P2 читает её и в карточке, и после загрузки). */
export function normalizeAiDocument(raw: unknown): AiDocument {
  if (!isObject(raw)) return invalid();
  const id = uuidOrNull(raw.id);
  const audience = raw.audience === "client" || raw.audience === "internal" ? raw.audience : null;
  const source = raw.source === "upload" || raw.source === "seed_kb" || raw.source === "lab" ? raw.source : null;
  if (!id || typeof raw.title !== "string" || !audience || !source || typeof raw.status !== "string"
    || !DOCUMENT_STATUSES.has(raw.status) || typeof raw.updatedAt !== "string") return invalid();
  const ref = isObject(raw.sourceRef) ? raw.sourceRef : {};
  return Object.freeze({
    id, title: raw.title.slice(0, 240), kind: text(raw.kind, 20), audience, status: raw.status as AiDocumentStatus,
    stage: nullableText(raw.stage, 20), progress: smallInt(raw.progress, 100) ?? 0,
    errorCode: nullableText(raw.errorCode, 64), source,
    sourceNodeVersion: smallInt(ref.nodeVersion, 1_000_000) ?? (typeof ref.nodeVersion === "string" && /^\d{1,6}$/u.test(ref.nodeVersion) ? Number(ref.nodeVersion) : null),
    editedInLab: raw.editedInLab === true,
    rowVersion: smallInt(raw.rowVersion, Number.MAX_SAFE_INTEGER) ?? invalid(),
    docVersion: smallInt(raw.docVersion, 1_000_000) ?? 1,
    replacesId: uuidOrNull(raw.replacesId),
    pageCount: smallInt(raw.pageCount, 300),
    chunkCount: smallInt(raw.chunkCount, 1_000_000) ?? 0,
    openReviewCount: smallInt(raw.openReviewCount, 1_000_000) ?? 0,
    updatedAt: raw.updatedAt,
  });
}

export function normalizeAiDocuments(value: unknown): Readonly<{ items: readonly AiDocument[]; hasMore: boolean; canManage: boolean; isAdmin: boolean }> {
  if (!isObject(value) || !Array.isArray(value.items) || typeof value.hasMore !== "boolean"
    || typeof value.canManage !== "boolean" || typeof value.isAdmin !== "boolean") return invalid();
  const items = value.items.map(normalizeAiDocument);
  return Object.freeze({ items: Object.freeze(items), hasMore: value.hasMore, canManage: value.canManage, isAdmin: value.isAdmin });
}

const STAGE_WORDS: Readonly<Record<string, string>> = {
  extract: "извлечение текста", ocr: "распознавание", structure: "разметка", chunk: "фрагменты",
  enrich: "заголовки", embed: "векторы", index: "индекс",
};

/** Документ остановлен до решения сотрудника (§7): похоже на документ клиента. */
export const AI_PERSONAL_DOCUMENT_CODE = "personal_document_suspected";

/**
 * Причина ошибки обработки — по-русски (§7: «Ошибка — по-русски, с кнопкой
 * «Повторить»»). Незнакомый код — «не удалось обработать», сам код строка
 * показывает моноширинным отдельно.
 */
export const AI_DOCUMENT_ERROR_COPY: Readonly<Record<string, string>> = Object.freeze({
  extract_failed: "не удалось извлечь текст",
  extract_timeout: "файл обрабатывался слишком долго",
  sandbox_timeout: "файл обрабатывался слишком долго",
  sandbox_memory: "файлу не хватило памяти при разборе",
  file_encrypted: "файл защищён паролем",
  file_corrupt: "файл повреждён",
  file_unsupported: "формат не поддерживается",
  file_empty: "в файле нет текста",
  too_many_pages: "больше 300 страниц",
  text_too_long: "больше 2 000 000 знаков текста",
  ocr_failed: "не удалось распознать скан",
  embedding_unavailable: "не удалось построить поиск по тексту",
  budget_exhausted: "исчерпан месячный лимит расходов на ИИ",
  model_unpriced: "у модели нет цены на сегодня",
  gemini_billing: "закончился оплаченный баланс Gemini",
  claude_billing: "закончился оплаченный баланс Claude",
  claude_auth: "Claude не принял ключ EVO",
  gemini_quota_day: "исчерпан дневной лимит запросов к модели",
  storage_unavailable: "файл недоступен в хранилище",
  original_missing: "файл не найден в хранилище",
  attempts_exhausted: "не получилось после нескольких попыток",
});

export function aiDocumentErrorReason(code: string | null): string {
  return (code && AI_DOCUMENT_ERROR_COPY[code]) ?? "не удалось обработать";
}

/**
 * Слово статуса документа и тон чипа (§7, P2): всегда со словом. «Нужна
 * сверка · n» — документ уже ищется, но n чисел ещё не проверены; «Похоже на
 * документ клиента» — остановлен до решения сотрудника.
 */
export function documentStatus(
  document: Pick<AiDocument, "status" | "stage" | "progress" | "errorCode" | "openReviewCount">,
): Readonly<{ label: string; tone: "ok" | "warn" | "danger" | "muted" }> {
  switch (document.status) {
    case "ready": return { label: "Готов", tone: "ok" };
    case "review": return document.openReviewCount > 0
      ? { label: `Нужна сверка · ${document.openReviewCount}`, tone: "warn" }
      : { label: "Исправление применяется", tone: "muted" };
    case "failed": return document.errorCode === AI_PERSONAL_DOCUMENT_CODE
      ? { label: "Похоже на документ клиента — не загружается", tone: "warn" }
      : { label: `Ошибка — ${aiDocumentErrorReason(document.errorCode)}`, tone: "danger" };
    case "superseded": return { label: "Заменён", tone: "muted" };
    case "queued": return { label: "В очереди", tone: "muted" };
    default: {
      const stage = document.stage ? STAGE_WORDS[document.stage] ?? null : null;
      const progress = document.progress > 0 ? `${document.progress}%` : null;
      const detail = [stage, progress].filter(Boolean).join(" ");
      return { label: `Обработка${detail ? ` · ${detail}` : ""}`, tone: "muted" };
    }
  }
}

export const AUDIENCE_LABEL: Readonly<Record<AiAudience, string>> = Object.freeze({ client: "Для клиентов", internal: "Внутреннее" });

export type AiRulesVersion = Readonly<{
  id: string; version: number; source: "seed" | "lab" | "manual"; createdAt: string; createdByName: string | null;
  confirmedAt: string | null; bytes: number; current: boolean;
}>;
export type AiRules = Readonly<{
  current: Readonly<{ id: string; version: number; body: string; source: "seed" | "lab" | "manual"; createdAt: string;
    createdByName: string | null; confirmedAt: string | null; confirmedByName: string | null; needsReview: boolean }> | null;
  versions: readonly AiRulesVersion[];
  canManage: boolean;
}>;

const RULE_SOURCES = new Set(["seed", "lab", "manual"]);
/** «Правила общения» — предел текста версии в байтах UTF-8 (269). */
export const AI_RULES_BYTE_LIMIT = 32_768;

export function normalizeAiRules(value: unknown): AiRules {
  if (!isObject(value) || !Array.isArray(value.versions) || typeof value.canManage !== "boolean") return invalid();
  let current: AiRules["current"] = null;
  if (value.current !== null && value.current !== undefined) {
    const raw = value.current;
    if (!isObject(raw) || !uuidOrNull(raw.id) || typeof raw.body !== "string" || typeof raw.createdAt !== "string"
      || !RULE_SOURCES.has(String(raw.source)) || smallInt(raw.version, 1_000_000) === null) return invalid();
    current = Object.freeze({
      id: uuidOrNull(raw.id)!, version: raw.version as number, body: raw.body, source: raw.source as "seed" | "lab" | "manual",
      createdAt: raw.createdAt, createdByName: nullableText(raw.createdByName, 200),
      confirmedAt: nullableText(raw.confirmedAt, 64), confirmedByName: nullableText(raw.confirmedByName, 200),
      needsReview: raw.needsReview === true,
    });
  }
  const versions = value.versions.map((raw) => {
    if (!isObject(raw) || !uuidOrNull(raw.id) || typeof raw.createdAt !== "string" || !RULE_SOURCES.has(String(raw.source))
      || smallInt(raw.version, 1_000_000) === null) return invalid();
    return Object.freeze({
      id: uuidOrNull(raw.id)!, version: raw.version as number, source: raw.source as "seed" | "lab" | "manual",
      createdAt: raw.createdAt, createdByName: nullableText(raw.createdByName, 200),
      confirmedAt: nullableText(raw.confirmedAt, 64), bytes: smallInt(raw.bytes, 1_000_000) ?? 0, current: raw.current === true,
    });
  });
  return Object.freeze({ current, versions: Object.freeze(versions), canManage: value.canManage });
}

export const RULE_SOURCE_LABEL: Readonly<Record<"seed" | "lab" | "manual", string>> = Object.freeze({
  seed: "из «Базы знаний»", lab: "из Лаборатории", manual: "вручную",
});

export type AiPurposeGroup = "answers" | "search" | "precompute" | "memory" | "documents" | "ocr" | "laboratory" | "autosend" | "probe" | "dictation";
export const PURPOSE_GROUP_LABEL: Readonly<Record<AiPurposeGroup, string>> = Object.freeze({
  answers: "Ответы клиентам", search: "Поиск", precompute: "Подготовка заранее", memory: "Память о клиенте",
  documents: "Обработка документов", ocr: "Распознавание сканов", laboratory: "Лаборатория", autosend: "Автоответчик",
  probe: "Проверка доступности", dictation: "Диктовка",
});

export type AiSpend = Readonly<{
  today: string; monthStart: string;
  todayUsd: number; monthUsd: number; monthEstimated: boolean; forecastUsd: number;
  monthlyCapUsd: number; reservedUsd: number; remainingUsd: number;
  answers: number; averageAnswerUsd: number | null;
  byGroup: readonly Readonly<{ group: AiPurposeGroup; usd: number; calls: number; estimated: boolean }>[];
  priceChanges: readonly Readonly<{ model: string; kind: string; effectiveFrom: string; usdPerMillion: number; previousUsdPerMillion: number | null }>[];
}>;

const money = (value: unknown): number | null => {
  const number = typeof value === "number" ? value : typeof value === "string" && /^-?\d+(?:\.\d+)?$/u.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) && number >= 0 && number < 1e9 ? number : null;
};
const isoDate = (value: unknown): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : null);

export function normalizeAiSpend(value: unknown): AiSpend {
  if (!isObject(value)) return invalid();
  const need = (number: number | null) => number ?? invalid();
  const groups = Object.keys(PURPOSE_GROUP_LABEL);
  return Object.freeze({
    today: isoDate(value.today) ?? invalid(),
    monthStart: isoDate(value.monthStart) ?? invalid(),
    todayUsd: need(money(value.todayUsd)),
    monthUsd: need(money(value.monthUsd)),
    monthEstimated: value.monthEstimated === true,
    forecastUsd: need(money(value.forecastUsd)),
    monthlyCapUsd: need(money(value.monthlyCapUsd)),
    reservedUsd: need(money(value.reservedUsd)),
    remainingUsd: need(money(value.remainingUsd)),
    answers: smallInt(value.answers, Number.MAX_SAFE_INTEGER) ?? need(money(value.answers)),
    averageAnswerUsd: value.averageAnswerUsd === null || value.averageAnswerUsd === undefined ? null : need(money(value.averageAnswerUsd)),
    byGroup: Object.freeze((Array.isArray(value.byGroup) ? value.byGroup : invalid()).map((raw) => {
      if (!isObject(raw) || typeof raw.group !== "string" || !groups.includes(raw.group)) return invalid();
      return Object.freeze({ group: raw.group as AiPurposeGroup, usd: need(money(raw.usd)), calls: smallInt(raw.calls, Number.MAX_SAFE_INTEGER) ?? 0, estimated: raw.estimated === true });
    })),
    priceChanges: Object.freeze((Array.isArray(value.priceChanges) ? value.priceChanges : []).flatMap((raw) => {
      if (!isObject(raw) || typeof raw.model !== "string" || typeof raw.kind !== "string") return [];
      const effectiveFrom = isoDate(raw.effectiveFrom), usdPerMillion = money(raw.usdPerMillion);
      if (!effectiveFrom || usdPerMillion === null) return [];
      return [Object.freeze({ model: raw.model.slice(0, 80), kind: raw.kind.slice(0, 20), effectiveFrom, usdPerMillion, previousUsdPerMillion: money(raw.previousUsdPerMillion) })];
    })),
  });
}

export type AiSettings = Readonly<{
  version: number;
  models: Readonly<{ answer: string; fast: string; embedding: string }>;
  unpricedModels: readonly string[];
  monthlyCapUsd: number;
  ratePerMemberMinute: number;
  consent: Readonly<{ recorded: boolean; at: string | null; byName: string | null; textVersion: string | null }>;
  /** «Память о клиенте» (P3, §9): по умолчанию выключена; включает сотрудник с ai.agent.manage. */
  memoryEnabled: boolean;
  canManage: boolean;
  isAdmin: boolean;
}>;

export function normalizeAiSettings(value: unknown): AiSettings {
  if (!isObject(value) || !isObject(value.models) || !isObject(value.consent)
    || typeof value.canManage !== "boolean" || typeof value.isAdmin !== "boolean") return invalid();
  const models = value.models, consent = value.consent;
  return Object.freeze({
    version: smallInt(value.version, Number.MAX_SAFE_INTEGER) ?? invalid(),
    models: Object.freeze({ answer: text(models.answer, 80), fast: text(models.fast, 80), embedding: text(models.embedding, 80) }),
    unpricedModels: Object.freeze((Array.isArray(value.unpricedModels) ? value.unpricedModels : []).filter((item): item is string => typeof item === "string")),
    monthlyCapUsd: money(value.monthlyCapUsd) ?? invalid(),
    ratePerMemberMinute: smallInt(value.ratePerMemberMinute, 1000) ?? 20,
    consent: Object.freeze({
      recorded: consent.recorded === true, at: nullableText(consent.at, 64), byName: nullableText(consent.byName, 200),
      textVersion: nullableText(consent.textVersion, 40),
    }),
    memoryEnabled: value.memoryEnabled === true,
    canManage: value.canManage,
    isAdmin: value.isAdmin,
  });
}

// ------------------------------------------------------------------ format

const USD_SMALL = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const USD = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Доллары: доли цента видны у малых сумм (0,0123 $), от десяти центов — с центами.
 * «≈» держится за сумму неразрывным пробелом (U+00A0), как и знак валюты у Intl:
 * в узкой ячейке сумма не разваливается на две строки.
 */
export function formatUsd(value: number, estimated = false): string {
  const formatted = (Math.abs(value) < 0.1 && value !== 0 ? USD_SMALL : USD).format(value);
  return estimated ? `≈\u00A0${formatted}` : formatted;
}

const DATE_TIME = new Intl.DateTimeFormat("ru-RU", {
  timeZone: PLATFORM_ORGANIZATION_TIMEZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const LONG_DATE = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** «06.10.2026, 14:05» по Бишкеку. */
export function aiDateTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : DATE_TIME.format(date);
}
/** «1 января 2027 г.» для даты без времени. */
export function aiLongDate(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : LONG_DATE.format(date);
}

/** Длина текста в байтах UTF-8 (предел правил — 32 КБ в базе). */
export function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}
