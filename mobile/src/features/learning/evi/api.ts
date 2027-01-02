// «Подбор с Эви»: два вызова одного маршрута {portal}/api/portal/mobile/evi с Bearer-токеном. POST - ход разговора (веб: серверное
// действие askEviAction): ответ сервера - тот же EviActionResult; здесь он строго разбирается, а все сбои транспорта сводятся к тем же
// шести исходам (EviFailure), что и на вебе: экран показывает ту же строку и то же одно действие. Тексты ответов сервера и ошибок
// наружу не отдаются. GET - «есть ли у сервера ключ Эви» (`{ available }`, веб: `eviOnline` на странице «Профессий»): приложение
// спрашивает его один раз за сеанс, чтобы не предлагать разговор, который заведомо не ответит; не узнали - `null`, как прежде.
import { isEviMood, type EviActionResult, type EviAnswer, type EviLink, type EviResult, type EviTurn } from "@web/lib/portal/evi";

export type EviFetch = (input: string, init: RequestInit) => Promise<Response>;

/** Модель может думать до 4 минут (итог со сверкой каталога): ждём чуть дольше серверного предела. */
const TIMEOUT_MS = 250_000;
/** Флаг «Эви отвечает» - чтение окружения сервера, не модель: долго ждать нечего. */
const STATUS_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Ссылки под репликой: незнакомый вид (сервер новее приложения) и кривая запись пропускаются, а не ломают реплику. */
function parseLinks(value: unknown): readonly EviLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): EviLink[] => {
    if (!isRecord(item)) return [];
    const { kind, id, code, label } = item;
    if (kind === "curator" || kind === "consultation") return [{ kind }];
    if (kind === "university" && typeof id === "string" && /^[0-9a-f-]{36}$/u.test(id) && typeof label === "string") return [{ kind, id, label }];
    if (kind === "country" && typeof code === "string" && /^[A-Z]{2}$/u.test(code) && typeof label === "string") return [{ kind, code, label }];
    return [];
  });
}

function parseResults(value: unknown): readonly EviResult[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  const results: EviResult[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.cardId !== "string" || typeof item.cardKey !== "string" || typeof item.title !== "string" || typeof item.why !== "string") return undefined;
    if (item.summary !== null && typeof item.summary !== "string") return undefined;
    results.push({ cardId: item.cardId, cardKey: item.cardKey, title: item.title, summary: item.summary, why: item.why });
  }
  return results;
}

/** Разбор тела ответа сервера; чужая форма - `null` (экран покажет «Не получилось ответить»). */
export function parseEviActionResult(value: unknown): EviActionResult | null {
  if (!isRecord(value)) return null;
  if (value.ok === false) {
    const reason = value.reason;
    if (reason !== "consent" && reason !== "unavailable" && reason !== "limit" && reason !== "busy" && reason !== "invalid" && reason !== "error") return null;
    return value.untilTomorrow === true ? { ok: false, reason, untilTomorrow: true } : { ok: false, reason };
  }
  const answer = value.ok === true ? value.answer : null;
  if (!isRecord(answer) || typeof answer.message !== "string" || answer.message.length === 0 || !isEviMood(answer.mood)) return null;
  if (!Array.isArray(answer.options) || !answer.options.every((option) => typeof option === "string") || typeof answer.multi !== "boolean") return null;
  const results = parseResults(answer.results);
  if (results === undefined) return null;
  const parsed: EviAnswer = {
    message: answer.message,
    mood: answer.mood,
    options: answer.options as string[],
    multi: answer.multi,
    results,
    links: parseLinks(answer.links),
  };
  return { ok: true, answer: parsed };
}

/** Ответ GET: ровно один флаг; чужая форма - `null` (не узнали). */
export function parseEviAvailability(value: unknown): boolean | null {
  return isRecord(value) && typeof value.available === "boolean" ? value.available : null;
}

export type EviApi = Readonly<{
  ask: (history: EviTurn[], lang: "ru" | "ky") => Promise<EviActionResult>;
  /**
   * Есть ли у сервера ключ Эви. `null` - не узнали (старый сервер без GET, сбой сети, чужой ответ, сессия не обновилась): экран
   * ведёт себя как раньше. Нет в подменах `{ ask }` из проверок - то же, что `null`.
   */
  available?: () => Promise<boolean | null>;
}>;

/**
 * `getToken` отдаёт актуальный access token сессии, `refreshToken` - обновляет её один раз на 401 (как скачивание и
 * загрузка документов). Токен уходит только на адрес портала.
 */
export function createEviApi(options: {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  refreshToken?: () => Promise<string | null>;
  fetch?: EviFetch;
}): EviApi {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch: EviFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function status(token: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
    try {
      return await doFetch(`${base}/api/portal/mobile/evi`, {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function send(token: string, body: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      return await doFetch(`${base}/api/portal/mobile/evi`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${token}` },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async available() {
      try {
        let token = await options.getToken();
        if (!token) return null;
        let response = await status(token);
        if (response.status === 401 && options.refreshToken) {
          token = await options.refreshToken();
          if (!token) return null;
          response = await status(token);
        }
        if (response.status !== 200) return null;
        let json: unknown = null;
        try {
          json = await response.json();
        } catch {
          json = null;
        }
        return parseEviAvailability(json);
      } catch {
        return null;
      }
    },
    async ask(history, lang) {
      const body = JSON.stringify({ history, locale: lang });
      try {
        let token = await options.getToken();
        if (!token) return { ok: false, reason: "error" };
        let response = await send(token, body);
        if (response.status === 401 && options.refreshToken) {
          token = await options.refreshToken();
          if (!token) return { ok: false, reason: "error" };
          response = await send(token, body);
        }
        if (response.status === 200) {
          let json: unknown = null;
          try {
            json = await response.json();
          } catch {
            json = null;
          }
          return parseEviActionResult(json) ?? { ok: false, reason: "error" };
        }
        // 403: аккаунт не студент кабинета; 429: частота на входе; 400: сервер не принял форму разговора.
        if (response.status === 403) return { ok: false, reason: "unavailable" };
        if (response.status === 429) return { ok: false, reason: "busy" };
        if (response.status === 400) return { ok: false, reason: "invalid" };
        return { ok: false, reason: "error" };
      } catch {
        return { ok: false, reason: "error" };
      }
    },
  };
}
