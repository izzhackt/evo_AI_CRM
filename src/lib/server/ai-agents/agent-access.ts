import "server-only";

import { AI_AGENT_CATALOG, type AiAgentKey } from "../../ai-agents/contract.ts";
import { isStaffPreview } from "../../platform-access.ts";
import type { ActivePlatformActor } from "../../platform-auth.ts";

/** Агенты-кураторы: единственные, кого выбирают кнопки карточки дела (`curatorAgentKey`). */
export const AI_AGENTS_CURATOR_KEYS: readonly AiAgentKey[] = AI_AGENT_CATALOG
  .filter((entry) => entry.groupKey === "curators").map((entry) => entry.key);

/**
 * Каких ИИ-агентов видит сотрудник и кому поручает (решения владельца 27.11 и 28.12.2026: «Продажи (Closer)» — только
 * руководителю отдела продаж, продажникам не открыт; куратор — только куратора своего направления; администратор — всех),
 * решает база: `platform_private.ai_agent_role_keys` (421, 492, 496).
 * Направление она берёт из карточки сотрудника и из области его роли. RPC `platform.ai_agents_*_v1` отдают и принимают только
 * своих агентов, на чужого отвечают отказом, поэтому второй копии правила в приложении нет.
 *
 * Здесь остаётся только просмотр роли: для базы это по-прежнему администратор, которому открыты все. Роль «Продажи» не
 * получает ни одного агента (Closer не для рядовых продажников), «Сопровождение» — всех кураторов: у роли нет человека и
 * направления (настоящего куратора показывает «Смотреть как»). `null` — не просмотр роли: решает база.
 */
export function aiAgentPreviewKeys(
  actor: Pick<ActivePlatformActor, "systemRole" | "presentationRole">,
): readonly AiAgentKey[] | null {
  if (!isStaffPreview(actor) || actor.presentationRole === "admin") return null;
  return actor.presentationRole === "sales" ? [] : AI_AGENTS_CURATOR_KEYS;
}
