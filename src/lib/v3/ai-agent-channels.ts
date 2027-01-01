/**
 * Переключатели каналов помощника в чате ОП (план §4.2 п. 6): чтение
 * `platform.ai_agent_channels_v1` и слова экрана. Без серверных импортов —
 * модуль читают и форма, и тесты.
 */
export type AiChannel = "whatsapp" | "instagram";

export const AI_CHANNELS: ReadonlyArray<Readonly<{ key: AiChannel; label: string }>> = Object.freeze([
  { key: "whatsapp", label: "WhatsApp" },
  { key: "instagram", label: "Instagram" },
]);

export type AiChannels = Readonly<{ whatsapp: boolean; instagram: boolean; canManage: boolean }>;

/** Терпимое чтение: лишние ключи не мешают; неполный или кривой ответ — ошибка. */
export function normalizeAiChannels(value: unknown): AiChannels {
  const row = value as Readonly<Record<string, unknown>> | null;
  if (!row || typeof row !== "object" || Array.isArray(row)
    || typeof row.whatsapp !== "boolean" || typeof row.instagram !== "boolean" || typeof row.canManage !== "boolean") {
    throw new Error("ai_channels_invalid");
  }
  return Object.freeze({ whatsapp: row.whatsapp, instagram: row.instagram, canManage: row.canManage });
}

const name = (channel: AiChannel) => AI_CHANNELS.find((item) => item.key === channel)!.label;

export const AI_CHANNEL_COPY = Object.freeze({
  title: "Где работает помощник",
  about: "В выключенном канале помощник не отвечает ни днём, ни ночью. Меняет только администратор.",
  on: "Включён",
  off: "Выключен",
  enable: "Включить",
  disable: "Выключить",
  action: (channel: AiChannel, enabled: boolean) => `${enabled ? "Включить" : "Выключить"} ${name(channel)}`,
  saved: (channel: AiChannel, enabled: boolean) => `${name(channel)}: ${enabled ? "включён" : "выключен"}.`,
  forbidden: "Менять каналы может только администратор.",
  failed: "Не получилось сохранить. Обновите страницу и проверьте.",
  unavailable: "Не удалось загрузить каналы. Обновите страницу.",
});
