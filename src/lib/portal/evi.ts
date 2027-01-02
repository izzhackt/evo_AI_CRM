/**
 * Эви — ИИ-профориентатор во вкладке «Подбор с Эви» раздела «Профессии» (решение владельца 16.11.2026). Модуль без
 * сервера и сети: форма ответа, строгий разбор того, что вернула модель, и проверка истории разговора, которую
 * присылает браузер. Всё, что не проходит разбор, — отказ, а не догадка: экран показывает «не получилось» и
 * «Повторить», выдуманного ответа нет.
 */

/** Мимика маскота: каждая — настоящее состояние разговора, а не украшение. */
export const EVI_MOODS = ["talk", "happy", "wow", "thinking", "eureka"] as const;
export type EviMood = (typeof EVI_MOODS)[number];

export const EVI_LIMITS = {
  /** Сообщений в разговоре (обе стороны). Длиннее — «начни новый чат». */
  maxTurns: 40,
  /** Одно сообщение ученика, символов. */
  maxUserChars: 500,
  /** Одна реплика Эви, которую браузер присылает обратно в истории, символов. */
  maxAssistantChars: 1200,
  maxOptions: 6,
  maxOptionChars: 60,
  maxWhyChars: 400,
  results: 3,
  /** Ссылок «следующий шаг» под одной репликой. */
  maxLinks: 2,
} as const;

/** Реплика разговора от браузера или приложения; `picks` — ключи трёх профессий, названных в этой реплике Эви. */
export type EviTurn = Readonly<{ role: "user" | "assistant"; content: string; picks?: readonly string[] }>;

/** Направление из каталога «Профессии»: ключ карточки и объяснение, почему подходит. */
export type EviPick = Readonly<{ cardKey: string; why: string }>;

/** Ссылка, как её просит модель: id вуза из поиска, код страны или «куратору». Проверяет ядро хода по каталогу. */
export type EviLinkRequest = Readonly<{ kind: "university" | "country" | "curator"; ref: string }>;

/**
 * Следующий шаг под репликой, уже проверенный сервером: вуз или вузы страны из каталога, чат с куратором (клиент с
 * сопровождением) или консультация (без сопровождения). Подписи и адреса выбирает экран, а не модель.
 */
export type EviLink =
  | Readonly<{ kind: "university"; id: string; label: string }>
  | Readonly<{ kind: "country"; code: string; label: string }>
  | Readonly<{ kind: "curator" }>
  | Readonly<{ kind: "consultation" }>;

export type EviReply = Readonly<{
  message: string;
  mood: EviMood;
  options: readonly string[];
  multi: boolean;
  /** Ровно три карточки каталога или null, пока итога нет. */
  picks: readonly EviPick[] | null;
  links: readonly EviLinkRequest[];
}>;

/**
 * Направление, готовое к показу: карточка каталога (id и ключ — по ключу находится фото профессии), её название и
 * строка «чем занимается» на языке кабинета (из самой карточки, не от модели; null — не рисуется) и объяснение Эви,
 * почему подходит.
 */
export type EviResult = Readonly<{ cardId: string; cardKey: string; title: string; summary: string | null; why: string }>;

export type EviAnswer = Readonly<{
  message: string;
  mood: EviMood;
  options: readonly string[];
  multi: boolean;
  results: readonly EviResult[] | null;
  /** Нет в ответах старого сервера: тогда ссылок нет. */
  links?: readonly EviLink[];
}>;

/** `daily` — только на экране: сервер присылает `busy` с `untilTomorrow`, чтобы выпущенное приложение понимало ответ. */
export type EviFailure = "consent" | "unavailable" | "limit" | "busy" | "daily" | "invalid" | "error";

export type EviActionResult =
  | Readonly<{ ok: true; answer: EviAnswer }>
  /** `untilTomorrow` — у `busy`: ответы на сегодня кончились (суточный лимит в базе). */
  | Readonly<{ ok: false; reason: Exclude<EviFailure, "daily">; untilTomorrow?: true }>;

export function eviFailure(result: Extract<EviActionResult, { ok: false }>): EviFailure {
  return result.reason === "busy" && result.untilTomorrow ? "daily" : result.reason;
}

/**
 * Одно действие, которым ученик выходит из сбоя: повторить тот же вопрос, начать заново или, пока Эви недоступен,
 * открыть каталог профессий (поле ввода тогда закрыто — сообщения без ответа не копятся). Согласие на ИИ-помощников
 * ученик даёт при регистрации, на рабочих экранах его не спрашивают (решения владельца 07.11 и 14.11.2026, повторено
 * 17.11): отозвал его посреди разговора — для Эви это то же «недоступен».
 */
export const EVI_FAILURE_ACTION = {
  error: "retry",
  busy: "retry",
  daily: "catalog",
  limit: "restart",
  invalid: "restart",
  consent: "catalog",
  unavailable: "catalog",
} as const satisfies Record<EviFailure, "retry" | "restart" | "catalog">;

/**
 * Такт робота (исключение владельца 17.11.2026): сначала реакция на новый ответ, потом «говорит» по длине реплики,
 * потом спокойное лицо. Текст при этом виден сразу — такт ничего не задерживает. Миллисекунды.
 */
export const EVI_BEAT = {
  react: { happy: 900, wow: 900, eureka: 2400 },
  /** Короткая радость на действие ученика: выбрал вариант, отправил ответ. */
  poke: 700,
  perWord: 60,
  base: 400,
  speakMin: 800,
  speakMax: 2400,
} as const;

/** Сколько робот «говорит» реплику: 60 мс на слово плюс 400 мс, от 0,8 до 2,4 с. */
export function eviSpeakMs(text: string): number {
  const words = text.trim().split(/\s+/u).filter(Boolean).length;
  return Math.min(EVI_BEAT.speakMax, Math.max(EVI_BEAT.speakMin, words * EVI_BEAT.perWord + EVI_BEAT.base));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // Управляющие символы убираем, разрывы строк оставляем: Эви пишет короткими абзацами.
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "").trim();
  if (text.length === 0 || text.length > max) return null;
  return text;
}

export function isEviMood(value: unknown): value is EviMood {
  return typeof value === "string" && (EVI_MOODS as readonly string[]).includes(value);
}

/**
 * Достаёт один JSON-объект из текста модели: весь текст, тело одного блока ```json``` или кусок от первой `{` до
 * последней `}`. Ничего не нашлось — null.
 */
export function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(text);
  const candidates = [text, fenced?.[1] ?? "", text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)];
  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const value: unknown = JSON.parse(trimmed);
      if (isPlainObject(value)) return value;
    } catch {
      // следующий кандидат
    }
  }
  return null;
}

/**
 * Строгий разбор ответа модели. `cardKeys` — ключи опубликованных карточек: направление вне каталога, повтор
 * карточки или не ровно три направления — отказ всего ответа (браузер покажет «Повторить»).
 */
export function parseEviReply(value: unknown, cardKeys: ReadonlySet<string>): EviReply | null {
  if (!isPlainObject(value)) return null;
  const message = cleanText(value.message, EVI_LIMITS.maxAssistantChars);
  if (message === null) return null;
  const rawOptions = Array.isArray(value.options) ? value.options : [];
  const options: string[] = [];
  for (const option of rawOptions) {
    const text = cleanText(option, EVI_LIMITS.maxOptionChars);
    if (text !== null && !options.includes(text)) options.push(text);
    if (options.length === EVI_LIMITS.maxOptions) break;
  }
  let picks: EviPick[] | null = null;
  if (value.results !== null && value.results !== undefined) {
    if (!Array.isArray(value.results) || value.results.length !== EVI_LIMITS.results) return null;
    picks = [];
    for (const item of value.results) {
      if (!isPlainObject(item) || typeof item.cardKey !== "string" || !cardKeys.has(item.cardKey)) return null;
      const why = cleanText(item.why, EVI_LIMITS.maxWhyChars);
      if (why === null || picks.some((pick) => pick.cardKey === item.cardKey)) return null;
      picks.push({ cardKey: item.cardKey, why });
    }
  }
  const mood: EviMood = picks !== null ? "eureka" : isEviMood(value.mood) && value.mood !== "eureka" ? value.mood : "talk";
  return { message, mood, options, multi: value.multi === true && options.length > 1, picks, links: parseEviLinkRequests(value.links) };
}

/** Ссылки из ответа модели: лишнее и повторы отбрасываются молча — без ссылки реплика всё равно верна. */
function parseEviLinkRequests(value: unknown): EviLinkRequest[] {
  if (!Array.isArray(value)) return [];
  const links: EviLinkRequest[] = [];
  for (const item of value) {
    if (!isPlainObject(item) || typeof item.ref !== "string" || item.ref.length > 64) continue;
    const kind = item.kind;
    if (kind !== "university" && kind !== "country" && kind !== "curator") continue;
    // Коды стран в каталоге — прописными, id вузов — строчными: приводим здесь, чтобы повтор не дал две одинаковые кнопки.
    const ref = kind === "curator" ? "" : kind === "country" ? item.ref.trim().toUpperCase() : item.ref.trim().toLowerCase();
    if (links.some((link) => link.kind === kind && link.ref === ref)) continue;
    links.push({ kind, ref });
    if (links.length === EVI_LIMITS.maxLinks) break;
  }
  return links;
}

const CARD_KEY = /^[a-z][a-z0-9-]{0,63}$/u;

/** Ключи профессий из истории: только для реплик Эви и только похожие на ключи; чего не узнали — не берём. */
function cleanPicks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((key): key is string => typeof key === "string" && CARD_KEY.test(key)).slice(0, EVI_LIMITS.results);
}

/**
 * История разговора из браузера: только роли user/assistant с непустым текстом в пределах лимитов, первое — реплика
 * Эви (приветствие), последнее — сообщение ученика, не длиннее `maxTurns`. Иначе null (лимит разговора отличается
 * отдельно — `historyTooLong`). Первое сообщение запроса к модели — заметка кабинета; история с репликой ученика
 * в начале слилась бы с ней.
 */
export function parseEviHistory(value: unknown): EviTurn[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > EVI_LIMITS.maxTurns) return null;
  const turns: EviTurn[] = [];
  for (const item of value) {
    if (!isPlainObject(item) || (item.role !== "user" && item.role !== "assistant")) return null;
    const max = item.role === "user" ? EVI_LIMITS.maxUserChars : EVI_LIMITS.maxAssistantChars;
    const content = cleanText(item.content, max);
    if (content === null) return null;
    const picks = item.role === "assistant" ? cleanPicks(item.picks) : [];
    turns.push(picks.length > 0 ? { role: item.role, content, picks } : { role: item.role, content });
  }
  return turns[0]?.role === "assistant" && turns[turns.length - 1]?.role === "user" ? turns : null;
}

export function historyTooLong(value: unknown): boolean {
  return Array.isArray(value) && value.length > EVI_LIMITS.maxTurns;
}
