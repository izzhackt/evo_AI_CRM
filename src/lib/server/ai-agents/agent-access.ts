import "server-only";

import { AI_AGENT_CATALOG, type AiAgentKey } from "../../ai-agents/contract.ts";
import type { ActivePlatformActor } from "../../platform-auth.ts";

/**
 * Кто каких ИИ-агентов видит и кому поручает (решение владельца 27.11.2026, повторено 29.11.2026): каждая роль — только
 * своих. Владелец и администратор — всех, в том числе «Директор / Аналитик»; продажник — только «Продажи (Closer)»; куратор —
 * только своего куратора по направлению, никогда «Продажи» и «Директора». Один помощник в приложении (Next.js): им фильтруют
 * хаб (список, поле «Что поручить?», «ждут решения»), страницу агента (чужой агент — назад на хаб), поручение и действия по
 * запуску и черновику (`agentKeys` контекста рантайма).
 *
 * Правило держит приложение, а не база. Миграций и RLS нет: RPC `platform.ai_agents_*_v1` проверяют только право
 * `ai.agent.use` / `ai.agent.manage` и (у «Директора») администратора, но не агента роли. Сотрудник с этим правом, который
 * обратится к базе в обход приложения (свой клиент Supabase с его же входом), получит и чужих агентов. Это известный недочёт,
 * отдельная задача (миграция с проверкой роли в самих RPC и чтением собственных направлений куратора); до неё правило —
 * защита интерфейса и серверных действий этого приложения, а не границы данных.
 *
 * Как роль читается из данных (без новых чтений, всё уже есть в `staff_access_snapshot`):
 *  - продажник — право «Работа с лидами» (`lead.sales.workflow.manage`, шаблоны Sales и Sales Manager миграции 173);
 *    у куратора его нет, а `lead.read` есть у обоих и роль не различает;
 *  - куратор — полный просмотр дела или анкеты (`case.read.full`, `profile.read.full`, шаблоны Admissions); у продажника
 *    только краткое дело;
 *  - направление куратора — область «направление» его назначений (`staff_role_assignments.scope_kind = 'direction'`,
 *    ключ CN / MY / EUROPE / AE / TR — те же, что у агентов-кураторов). Назначения «свои дела» направления не несут, а
 *    «Направления» карточки сотрудника (`staff_direction_assignments`) база отдаёт только администратору: тогда куратор
 *    видит всех агентов-кураторов (запасное правило владельца), но не «Продажи» и не «Директора»;
 *  - просмотр роли администратором — сама показанная роль: «Продажи» — агент продаж, «Сопровождение» — агенты-кураторы
 *    (у роли нет человека и направления).
 * Сотрудник без этих прав (бухгалтер, маркетинг) агентов не видит.
 */
export type AiAgentsAccessActor = Pick<ActivePlatformActor, "systemRole" | "presentationRole" | "permissionKeys" | "assignments">;

export type AiAgentsAccess = Readonly<{
  /** Ключи разрешённых агентов в порядке каталога. */
  keys: readonly AiAgentKey[];
  /** Как выбраны кураторы: по направлениям назначений, все (направления в данных нет) или кураторов роли нет. */
  curators: "directions" | "all" | "none";
}>;

/** Право продажника: «Работа с лидами». */
export const AI_AGENTS_SALES_PERMISSION = "lead.sales.workflow.manage";
/** Права куратора: полный просмотр дела и анкеты. */
export const AI_AGENTS_CURATOR_PERMISSIONS: readonly string[] = ["case.read.full", "profile.read.full"];

const ALL_KEYS: readonly AiAgentKey[] = AI_AGENT_CATALOG.map((entry) => entry.key);
const CURATORS = AI_AGENT_CATALOG.filter((entry) => entry.groupKey === "curators");
/** Агенты-кураторы: единственные, кого выбирают кнопки карточки дела (`curatorAgentKey`). */
export const AI_AGENTS_CURATOR_KEYS: readonly AiAgentKey[] = CURATORS.map((entry) => entry.key);

export function aiAgentsAccess(actor: AiAgentsAccessActor): AiAgentsAccess {
  const preview = actor.systemRole === "admin" ? actor.presentationRole : null;
  if (actor.systemRole === "admin" && (preview === null || preview === "admin")) return { keys: ALL_KEYS, curators: "all" };
  const sales = preview !== null ? preview === "sales" : actor.permissionKeys.includes(AI_AGENTS_SALES_PERMISSION);
  const curator = preview !== null
    ? preview === "admissions"
    : AI_AGENTS_CURATOR_PERMISSIONS.some((permission) => actor.permissionKeys.includes(permission));
  const directions = new Set(preview !== null ? [] : actor.assignments
    .filter((assignment) => assignment.scope.kind === "direction" && assignment.scope.key !== null)
    .map((assignment) => assignment.scope.key));
  const own = CURATORS.filter((entry) => entry.direction !== null && directions.has(entry.direction)).map((entry) => entry.key);
  const curatorKeys = new Set<AiAgentKey>(!curator ? [] : own.length > 0 ? own : CURATORS.map((entry) => entry.key));
  return {
    keys: ALL_KEYS.filter((key) => (sales && key === "sales") || curatorKeys.has(key)),
    curators: !curator ? "none" : own.length > 0 ? "directions" : "all",
  };
}

/** Ключи агентов, которых сотрудник видит и которым поручает. */
export function aiAgentKeysFor(actor: AiAgentsAccessActor): readonly AiAgentKey[] {
  return aiAgentsAccess(actor).keys;
}

/** Агент разрешён сотруднику: иначе его страница уводит на хаб, а запуск отказывает. */
export function aiAgentAllowedFor(actor: AiAgentsAccessActor, key: AiAgentKey): boolean {
  return aiAgentsAccess(actor).keys.includes(key);
}
