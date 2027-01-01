import "server-only";

import { createHash } from "node:crypto";

import { ANTHROPIC_API_BASE_URL, anthropicHeaders, sendAnthropicRequest } from "../../integrations/anthropic.ts";
import { EVI_MODEL } from "./prompt.ts";

/*
 * Один ход Эви через Claude Messages API (POST /v1/messages) — через общий адаптер Claude API
 * (src/lib/integrations/anthropic.ts), как и клиент ИИ-агентов. Имя настройки своё — `EVO_EVI_ANTHROPIC_API_KEY`; значение может быть тем же
 * ключом, что у агентов (решение владельца 25.12.2026), тогда траты учеников ограничивает `limiter.ts`. На сервер ключ
 * кладёт владелец. Ключ, тексты ученика и ответы модели не попадают ни в ошибки, ни в журнал.
 *
 * Запрос (сверено с документацией Claude API 17.11.2026, модель claude-sonnet-5-5): мышление адаптивное — параметр
 * `thinking` не передаётся (у Sonnet 5.5 оно включено всегда; `disabled` — ошибка 400); глубину задаёт
 * `output_config.effort`; ответ — JSON по схеме (`output_config.format`); системный промт — один блок с кешем.
 * Инструменты (поиск по каталогу вузов) исполняет наш сервер: пока модель отвечает вызовом инструмента, ей
 * возвращаются результаты, до `MAX_TOOL_ROUNDS` кругов за ход; последний круг — уже без инструментов.
 */

export type Env = Readonly<Record<string, string | undefined>>;

export const EVI_ENV = { apiKey: "EVO_EVI_ANTHROPIC_API_KEY" } as const;

const API_URL = `${ANTHROPIC_API_BASE_URL}/v1/messages`;
/** Мышление считается в `max_tokens`: на итоге модель сверяет все карточки каталога, места нужно с запасом. */
const MAX_TOKENS = 16_000;
/** С 7-го сообщения ученика — окно итога: сверка каталога, где важна строгость. */
const HIGH_EFFORT_FROM = 7;
/** Итог с полной сверкой каталога может думать долго: весь ход (со всеми кругами) ждём до 4 минут, без повтора по таймауту. */
const TIMEOUT_MS = 240_000;
/** Кругов «вызов инструмента → результат» за один ход: поиск, страница вуза, ещё один. */
export const MAX_TOOL_ROUNDS = 3;
/** Ключ отозван, нет денег или лимит трат на ключе исчерпан, модель недоступна аккаунту — повтор не поможет. */
const ACCOUNT_STATUSES = new Set([401, 402, 403, 404]);
const RETRY_DELAY_MS = 800;

export function readEviApiKey(env: Env): string | null {
  const value = env[EVI_ENV.apiKey]?.trim();
  return value ? value : null;
}

/**
 * Непрозрачная метка ученика для памяти разговора в кабинете: по ней разговор не достаётся другому ученику в той же
 * вкладке. Сам идентификатор в страницу не уходит — только его хеш.
 */
export function eviOwnerKey(authUserId: string): string {
  return createHash("sha256").update(`evi-memory:${authUserId}`).digest("base64url").slice(0, 22);
}

export type EviMessage = Readonly<{ role: "user" | "assistant"; content: string }>;

/**
 * Сбой вызова, без текстов и ключа: `rate_limited` — 429 после повтора; `refused` — модель отказалась отвечать на эту
 * переписку (повтор той же истории снова получит отказ); `unavailable` — ключ или аккаунт не работают (401–404);
 * `failed` — остальное (сеть, таймаут, 5xx, ответ без текста).
 */
export type EviModelErrorCode = "rate_limited" | "refused" | "unavailable" | "failed";

export class EviModelError extends Error {
  readonly code: EviModelErrorCode;
  constructor(code: EviModelErrorCode) {
    super(`Evi model call: ${code}.`);
    this.name = "EviModelError";
    this.code = code;
  }
}

/** Глубина мышления: `medium` на вопросах, `high` с 7-го сообщения ученика (итог и «подбери заново»). */
export function eviEffort(studentMessages: number): "medium" | "high" {
  return studentMessages >= HIGH_EFFORT_FROM ? "high" : "medium";
}

/** Соседние сообщения одной роли склеиваются (API ждёт чередование), разговор начинается с сообщения ученика. */
export function alternate(messages: readonly EviMessage[]): EviMessage[] {
  const merged: EviMessage[] = [];
  for (const message of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === message.role) merged[merged.length - 1] = { role: last.role, content: `${last.content}\n\n${message.content}` };
    else merged.push(message);
  }
  return merged;
}

/** Тело запроса. Без `temperature`, `top_p`, `thinking` и предзаполнения ответа: у Sonnet 5.5 это ошибки 400. */
export function eviRequestBody(options: Readonly<{
  system: string;
  messages: readonly EviMessage[];
  effort: "medium" | "high";
  schema: object;
  tools?: readonly object[];
}>) {
  return {
    model: EVI_MODEL,
    max_tokens: MAX_TOKENS,
    ...(options.tools ? { tools: options.tools } : {}),
    system: [{ type: "text", text: options.system, cache_control: { type: "ephemeral" } }],
    messages: alternate(options.messages),
    output_config: { effort: options.effort, format: { type: "json_schema", schema: options.schema } },
  };
}

/**
 * Текст ответа: блоки `text` по типу (перед ними идут пустые блоки мышления). Обрыв по `max_tokens` или ответ без
 * текста — null: ученик видит «не получилось» и «Повторить». Отказ модели (`refusal`) — `EviModelError("refused")`.
 */
export function eviReplyText(body: unknown): string | null {
  if (body === null || typeof body !== "object") return null;
  const { content, stop_reason: stopReason } = body as { content?: unknown; stop_reason?: unknown };
  if (stopReason === "refusal") throw new EviModelError("refused");
  if (stopReason === "max_tokens" || !Array.isArray(content)) return null;
  const parts = content
    .filter((part): part is { type: "text"; text: string } => (
      part !== null && typeof part === "object" && part.type === "text" && typeof part.text === "string"
    ))
    .map((part) => part.text);
  return parts.length > 0 ? parts.join("") : null;
}

type ToolCall = Readonly<{ id: string; name: string; input: unknown }>;

/** Вызовы инструментов в ответе; пусто — модель ответила сама. */
export function eviToolCalls(body: unknown): ToolCall[] {
  if (body === null || typeof body !== "object") return [];
  const { content, stop_reason: stopReason } = body as { content?: unknown; stop_reason?: unknown };
  if (stopReason !== "tool_use" || !Array.isArray(content)) return [];
  return content.filter((part): part is { type: "tool_use"; id: string; name: string; input: unknown } => (
    part !== null && typeof part === "object" && part.type === "tool_use" && typeof part.id === "string" && typeof part.name === "string"
  )).map(({ id, name, input }) => ({ id, name, input }));
}

export type EviRunTool = (name: string, input: unknown) => Promise<Readonly<{ content: string; isError?: true }>>;

type RequestOptions = Readonly<{ apiKey: string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number }>;

/** Один запрос к модели. Повтор один раз при 429, 5xx и сбое сети; остальное — сразу `failed`. Ждём не дольше срока хода. */
async function requestEviModel(options: RequestOptions, payload: object, deadline: number): Promise<unknown> {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const body = JSON.stringify(payload);
  let rateLimited = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS);
    const timeoutMs = deadline - now();
    if (timeoutMs <= 0) break;
    let response: Response;
    try {
      response = await sendAnthropicRequest({
        fetch: doFetch,
        url: API_URL,
        method: "POST",
        headers: anthropicHeaders(options.apiKey),
        body,
        timeoutMs,
        cache: "no-store",
      });
    } catch (error) {
      // Таймаут — ответ слишком долгий, а не сбой сети: повтор той же переписки снова упрётся в него.
      if (error instanceof DOMException && error.name === "TimeoutError") break;
      continue;
    }
    if (response.ok) return response.json().catch(() => null);
    if (ACCOUNT_STATUSES.has(response.status)) throw new EviModelError("unavailable");
    rateLimited = response.status === 429;
    if (response.status !== 429 && response.status < 500) break;
  }
  throw new EviModelError(rateLimited ? "rate_limited" : "failed");
}

/**
 * Ответ модели на ход. Пока она вызывает инструменты, они исполняются здесь и возвращаются вместе с её прошлым ответом
 * без изменений (блоки мышления тоже — так требует API). Текст — из последнего ответа.
 */
export async function callEviModel(options: RequestOptions & Readonly<{ body: object; runTool?: EviRunTool }>): Promise<string> {
  let payload = options.body as Readonly<{ messages: readonly unknown[] }>;
  // Общий срок на ход: приложение ждёт ответ 250 секунд, а кругов с инструментами и повторов может быть несколько.
  const deadline = (options.now ?? Date.now)() + TIMEOUT_MS;
  for (let round = 0; ; round += 1) {
    const response = await requestEviModel(options, payload, deadline);
    const calls = options.runTool ? eviToolCalls(response) : [];
    if (calls.length === 0 || round >= MAX_TOOL_ROUNDS) {
      const text = eviReplyText(response);
      if (text === null) throw new EviModelError("failed");
      return text;
    }
    const results = await Promise.all(calls.map(async (call) => {
      const result = await options.runTool!(call.name, call.input);
      return { type: "tool_result", tool_use_id: call.id, content: result.content, ...(result.isError ? { is_error: true } : {}) };
    }));
    payload = {
      ...payload,
      messages: [...payload.messages, { role: "assistant", content: (response as { content: unknown }).content }, { role: "user", content: results }],
      ...(round + 1 === MAX_TOOL_ROUNDS ? { tool_choice: { type: "none" } } : {}),
    };
  }
}
