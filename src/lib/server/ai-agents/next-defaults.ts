import "server-only";

import { AI_AGENT_DEFAULTS, AI_AGENT_PREAMBLE } from "@/content/ai-agents";
import type { NextAgentDefaults, NextAgentsHasDefault } from "@/components/staff/ai-agents-next/agent-defaults";
import { AI_AGENT_KEYS, type AiAgentKey } from "@/lib/ai-agents/contract";
import type { AiAgentTab } from "@/lib/v3/ai-agents-view";

/**
 * Что страница агента отдаёт «Новому виду» из каталога текстов: булево всегда, текст — только вкладке, которой он нужен
 * («Правила агента» — весь промпт, «Настройки» — поручение по расписанию). Модуль серверный (`server-only`): клиентский
 * модуль, который его импортирует, не соберётся, и каталог не попадёт в файлы для браузера.
 */
export function nextAgentDefaults(key: AiAgentKey, tab: AiAgentTab): NextAgentDefaults {
  const defaults = AI_AGENT_DEFAULTS[key];
  return {
    hasInstructions: defaults.hasInstructions,
    ...(tab === "instructions" ? { instructions: defaults.instructions, ...(defaults.hasInstructions ? {} : { starter: AI_AGENT_PREAMBLE }) } : {}),
    ...(tab === "settings" ? { schedulePrompt: defaults.schedulePrompt } : {}),
  };
}

/**
 * Хаб: есть ли инструкция по умолчанию у агентов `keys` (без списка — у всех). Хабу роли отдают только её агентов
 * (`aiAgentKeysFor`): булево про чужого агента в браузер не уходит.
 */
export function nextAgentsHasDefault(keys: readonly AiAgentKey[] = AI_AGENT_KEYS): NextAgentsHasDefault {
  return Object.fromEntries(keys.map((key) => [key, AI_AGENT_DEFAULTS[key].hasInstructions])) as NextAgentsHasDefault;
}
