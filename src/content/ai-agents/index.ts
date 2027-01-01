import { AI_AGENT_KEYS, type AiAgentKey } from "../../lib/ai-agents/contract.ts";
import { AI_AGENT_PREAMBLE_TEXT, AI_AGENT_PROHIBITIONS_TEXT, AI_AGENT_PROMPT_SOURCES } from "./prompts.generated.ts";

/*
 * Тексты агентов «ИИ-агенты» (контракт §E). Источник правды — src/content/ai-agents/<key>/{role,rules}.md
 * (+ tools.json — набор инструментов, _shared/preamble.md — общая преамбула, _shared/prohibitions.md — общие запреты);
 * prompts.generated.ts и tool-grants.generated.ts собирает scripts/maintenance/build-ai-agent-prompts.mjs (проверка: --check).
 * Модуль чистый: без server-only и fs — его читают и сервер (синхронизация с Claude),
 * и страницы (редактор инструкции).
 */

export type AiAgentDefault = Readonly<{
  key: AiAgentKey;
  /** Весь промпт агента по умолчанию: общие правила EVO и его роль одним текстом. Пусто — роли ещё нет. */
  instructions: string;
  /** Текст поручения для запуска по расписанию и кнопки «Запустить по расписанию сейчас»; null — расписания нет. */
  schedulePrompt: string | null;
  hasInstructions: boolean;
}>;

/**
 * Общие правила EVO. Это только начало стандартного текста каждого агента и заготовка для агента без роли:
 * к своему тексту из CRM код их не добавляет (решение владельца 27.12.2026).
 */
export const AI_AGENT_PREAMBLE: string = AI_AGENT_PREAMBLE_TEXT;

/**
 * Общие запреты EVO. Добавляются в конец промпта каждого агента — со стандартными правилами и со своими из CRM (план владельца
 * 01.01.2027): запрет не пропадает, когда стандартный текст заменяют своим. В поле «Правила агента» их нет — это не правила агента.
 */
export const AI_AGENT_PROHIBITIONS: string = AI_AGENT_PROHIBITIONS_TEXT;

/** Стандартный промпт: общие правила + роль. Без роли промпта нет: одних общих правил мало, чтобы включить агента. */
function defaultPrompt(role: string): string {
  if (role.trim() === "") return "";
  return AI_AGENT_PREAMBLE ? `${AI_AGENT_PREAMBLE}\n\n---\n\n${role}` : role;
}

export const AI_AGENT_DEFAULTS: Readonly<Record<AiAgentKey, AiAgentDefault>> = Object.freeze(
  Object.fromEntries(
    AI_AGENT_KEYS.map((key) => {
      const source = AI_AGENT_PROMPT_SOURCES[key];
      const instructions = defaultPrompt(source.instructions);
      return [
        key,
        Object.freeze({
          key,
          instructions,
          schedulePrompt: source.schedulePrompt,
          hasInstructions: instructions.trim() !== "",
        }),
      ];
    }),
  ) as Record<AiAgentKey, AiAgentDefault>,
);

/**
 * Весь system-промпт агента Claude: правила из поля в CRM (свои, если заданы и не пусты, иначе стандартные) и общие запреты.
 * Без правил промпта нет: одни запреты не включают агента.
 */
export function effectiveAiAgentInstructions(key: AiAgentKey, instructionsOverride: string | null): string {
  const own = instructionsOverride?.trim();
  const rules = own ? own : AI_AGENT_DEFAULTS[key].instructions;
  return rules ? `${rules}\n\n---\n\n${AI_AGENT_PROHIBITIONS}` : "";
}
