/**
 * Поручение про партнёра: агенту уходит только его id в начале текста (название, найденное в интернете,
 * в поручение сотрудника не кладётся). Людям это начало не показываем.
 */
const PARTNER_PREFIX = /^Партнёр partner_id=[0-9a-f-]{36}\.\s*/u;

export const withAiAgentPartner = (partnerId: string, text: string): string => `Партнёр partner_id=${partnerId}. ${text}`;

export const stripAiAgentPartner = (text: string): string => text.replace(PARTNER_PREFIX, "");
