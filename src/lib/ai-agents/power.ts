/**
 * Общий выключатель ИИ-агентов (решение владельца 28.12.2026, миграция 493). Переключает только системный администратор; пока
 * выключено, сотрудники агентами не пользуются, события их не запускают, а администратор может проверять их вручную. Что
 * закрывает выключатель, решает база (`platform_private.ai_agents_off` в функциях агентов) — приложение только показывает.
 */
export const AI_AGENTS_POWER_RPC = { get: "ai_agents_power_v1", set: "ai_agents_power_set_v1" } as const;

/** Отказ базы, когда выключено (сообщение 42501), и слова про него. */
export const AI_AGENTS_OFF_CODE = "ai_agents_off";
export const AI_AGENTS_OFF_LINE = "ИИ-агенты выключены администратором.";

export type AiAgentsPower = Readonly<{
  off: boolean;
  /** Когда и кем переключали в последний раз; не переключали — null. */
  changedAt: string | null;
  changedByName: string | null;
  /** Может переключать: системный администратор. */
  canSwitch: boolean;
}>;

/** Терпимое чтение: лишние ключи не мешают; без `off` ответа нет. */
export function parseAiAgentsPower(value: unknown): AiAgentsPower | null {
  if (typeof value !== "object" || value === null) return null;
  const data = value as Record<string, unknown>;
  if (typeof data.off !== "boolean") return null;
  return Object.freeze({
    off: data.off,
    changedAt: typeof data.changedAt === "string" ? data.changedAt : null,
    changedByName: typeof data.changedByName === "string" ? data.changedByName : null,
    canSwitch: data.canSwitch === true,
  });
}

/** Выключено для этого зрителя: выключено, и он не тот, кто проверяет агентов (администратор). */
export const aiAgentsOffFor = (power: AiAgentsPower | null): boolean => power !== null && power.off && !power.canSwitch;
