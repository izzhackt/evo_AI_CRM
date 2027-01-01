import "../../ai-agents.css";

import { randomUUID } from "node:crypto";

import { notFound, redirect } from "next/navigation";

import { NextAgentPageLazy, NextAgentUnavailableLazy } from "@/components/staff/ai-agents-next/NextAgentsLazy";
import { agentGate } from "@/components/staff/ai-agents-next/agent-gate";
import { chatAgentOptions, chatDraftsFor, type NextChatData } from "@/components/staff/ai-agents-next/chat-model";
import { waitingElsewhere } from "@/components/staff/ai-agents-next/hub-wait";
import { taskComposerAccess } from "@/components/staff/tasks/task-composer-access";
import { AI_AGENT_TOOL_GRANTS } from "@/content/ai-agents/tool-grants.generated";
import { isAutopilotKey } from "@/lib/ai-agents/autopilot";
import { AI_AGENT_CATALOG, isAiAgentKey } from "@/lib/ai-agents/contract";
import { isStaffPreview, staffHasPermission } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { v3SectionTitle } from "@/lib/v3/navigation";
import { aiAgentFeatureOn } from "@/lib/server/ai-agent-internal-auth";
import { computeAiAgentConfigHash, resolveAiAgentsMcpUrl } from "@/lib/server/ai-agents/config-hash";
import { nextAgentDefaults, nextAgentsHasDefault } from "@/lib/server/ai-agents/next-defaults";
import { aiAgentsRuntimeAvailability, aiAgentsWhatsappDailyCapCents, readAiAgentWhatsappCap, reconcileAiAgentRuns } from "@/lib/server/ai-agents/runtime";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  aiAgentNeedsSync,
  aiAgentRunOnly,
  AI_AGENT_CONVERSATIONS_MAX,
  AI_AGENT_CONVERSATIONS_READ,
  ownCommandRuns,
  toConversationRow,
  type AiAgentConversationRow,
  parseAiAgentRoute,
  aiAgentHref,
  AI_AGENTS_HUB_HREF,
} from "@/lib/v3/ai-agents-view";
import {
  readAiAgent,
  readAiAgentAutopilot,
  readAiAgentBrain,
  readAiAgentDigests,
  readAiAgentDrafts,
  readAiAgentRun,
  readAiAgentRuns,
  readAiAgents,
  readAiAgentsPower,
} from "@/lib/v3/ai-agents-source";

export const dynamic = "force-dynamic";

/**
 * Вкладка браузера называет агента и раздел (названия берутся из каталога: чтения базы для заголовка не нужно);
 * слово раздела — то же, что у пункта меню (`v3SectionTitle`), как у карточки лида.
 */
export async function generateMetadata({ params }: Readonly<{ params: Promise<{ key: string }> }>) {
  const { key } = await params;
  const section = v3SectionTitle(`/ai-agents/${key}`) ?? "ИИ-агенты";
  const title = AI_AGENT_CATALOG.find((entry) => entry.key === key)?.title;
  return { title: title ? `${title} — ${section}` : section };
}

type Query = Record<string, string | string[] | undefined>;
const requestIdsFor = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, randomUUID()]));
const TWELVE_HOURS = 12 * 60 * 60 * 1000;

/**
 * Страница агента (контракт §D.4): шапка с переключателями «Включён» и «Авто»
 * (меняет только системный администратор), шесть вкладок настоящими ссылками
 * `?tab=`: Чат · Обзор · История работы · На одобрение · Правила агента · Настройки.
 * Читается только то, что нужно выбранной вкладке; хеш «нужна синхронизация»
 * считает сервер. Неизвестный ключ или вкладка — 404. «Чат» — на весь экран
 * (`NextChat`, холст «Чат C v2»): собственные разговоры сотрудника, агенты его
 * роли для переключателя (`readAiAgents`) и черновики его разговоров. Агенту,
 * которому сейчас нельзя дать задачу, адрес без `?tab=` открывает «Обзор»
 * (правило владельца 27.11.2026); явный `?tab=command` показывает запертый чат с причиной.
 * «Новый вид» — единственный вид (#1327). Менять переключатели, правила, расписание и синхронизацию может только настоящий
 * администратор вне просмотра роли (`canEdit`); остальные сотрудники и просмотр роли видят те же вкладки только для чтения.
 * Чужой агент (правило владельца 27.11.2026) не рисуется: база на него отвечает отказом, и страница уводит на хаб.
 * `?run=` — только запуск этого агента (`aiAgentRunOnly`): запуск другого агента — «Такого запуска нет», в браузер он не уходит.
 */
export default async function AiAgentPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ key: string }>; searchParams: Promise<Query> }>) {
  const { key } = await params;
  if (!isAiAgentKey(key)) notFound();
  const query = await searchParams;
  const route = parseAiAgentRoute(query);
  if (!route) notFound();
  const actor = await requireV3PageActor("/ai-agents");
  const preview = isStaffPreview(actor);
  const runtime = aiAgentsRuntimeAvailability();
  if (runtime.configured && !preview) {
    try { await reconcileAiAgentRuns({ staffClient: await createSupabaseServerClient(), actor }, { key }); } catch { /* сверка ленивая */ }
  }

  const [read, power] = await Promise.all([readAiAgent(actor, key), readAiAgentsPower(actor)]);
  if (read.status === "missing") notFound();
  if (read.status === "denied") redirect(AI_AGENTS_HUB_HREF);
  if (read.status !== "available") return <NextAgentUnavailableLazy agentKey={key} status={read.status} />;
  const detail = read.data;
  const canEdit = actor.systemRole === "admin" && !preview;
  const canManage = staffHasPermission(actor, "ai.agent.manage");
  // Агенту сейчас нельзя дать задачу — адрес без `?tab=` (хаб, переключатель агента в чате) открывает «Обзор» (владелец 27.11.2026).
  // Просмотр роли считается как сама роль: роль писала бы агенту, значит и просмотр открывает чат (запертый — словами).
  if (route.tab === "command" && query.tab === undefined && !route.runId) {
    const forRole = agentGate({ detail, canEdit, preview: false, runtimeConfigured: runtime.configured, defaultHasInstructions: nextAgentDefaults(key, "command").hasInstructions });
    if (!forRole.canRun) redirect(aiAgentHref(key, { tab: "overview" }));
  }
  // «Нужна синхронизация»: хеш настроек, который ушёл в Claude, против текущего. Не смог посчитать — не гадаем.
  let needsSync = false;
  try {
    const current = computeAiAgentConfigHash({
      key, title: detail.title, model: detail.model, instructionsOverride: detail.instructionsOverride,
      // Пока агенты выключены, в Claude уходит пустое расписание — с ним и сравниваем.
      scheduleCron: power?.off ? null : detail.scheduleCron, scheduleTz: detail.scheduleTz, schedulePromptOverride: detail.schedulePromptOverride,
      enabled: detail.enabled, mcpUrl: resolveAiAgentsMcpUrl(),
    });
    needsSync = aiAgentNeedsSync(detail.sync.status, detail.sync.configHash, current);
  } catch { needsSync = false; }

  const tab = route.tab;
  const now = new Date().toISOString();
  const chat = tab === "command";
  const [digestsRead, runsRead, runRead, draftsRead, conversationsRead, agentsRead, chatDraftsRead, brainRead] = await Promise.all([
    tab === "overview" ? readAiAgentDigests(actor, { key, limit: 6 }) : Promise.resolve(null),
    tab === "runs" && !route.runId ? readAiAgentRuns(actor, key, { limit: route.runsLimit + 1 }) : Promise.resolve(null),
    // Запуск по ссылке — только этого агента: запуск другого агента дальше этой строки не идёт («Такого запуска нет»).
    (tab === "runs" || chat) && route.runId ? readAiAgentRun(actor, route.runId).then((read) => aiAgentRunOnly(read, key)) : Promise.resolve(null),
    tab === "drafts" ? readAiAgentDrafts(actor, { key, status: route.draftsFilter === "pending" ? "pending" : null, limit: 50 }) : Promise.resolve(null),
    // «Мои разговоры» — собственные поручения сотрудника этому агенту (RPC без изменений: фильтр здесь).
    chat ? readAiAgentRuns(actor, key, { limit: AI_AGENT_CONVERSATIONS_READ }) : Promise.resolve(null),
    // Переключатель агента в чате и «Ещё N у других агентов» на «На одобрение» — только свои агенты (`readAiAgents`).
    chat || tab === "drafts" ? readAiAgents(actor) : Promise.resolve(null),
    // Черновики в ленте чата: последние черновики агента, дальше — только привязанные к своим разговорам (`chatDraftsFor`).
    chat ? readAiAgentDrafts(actor, { key, status: null, limit: 50 }) : Promise.resolve(null),
    // «Мозг агента» читает и меняет только администратор: остальным папок не читаем и не отдаём.
    tab === "settings" && canEdit ? Promise.all([readAiAgentBrain(actor, key, ""), readAiAgentBrain(actor, key, route.folder)]) : Promise.resolve(null),
  ]);
  const conversations = conversationsRead?.status === "available"
    ? ownCommandRuns(conversationsRead.data.runs, actor.membershipId, AI_AGENT_CONVERSATIONS_MAX)
    : [];

  // «Поручить» восстанавливает разговор: `?run=` или последний `command`-запуск этого сотрудника за 12 часов.
  // `?new=1` («Новый разговор») автоподхват пропускает: перезагрузка после него показывает пустой разговор.
  let resume = { runId: null as string | null, sendAuthority: false, run: null as AiAgentConversationRow | null };
  if (tab === "command") {
    if (route.runId && runRead?.status === "available" && runRead.data.run.agentKey === key) {
      resume = { runId: route.runId, sendAuthority: runRead.data.run.sendAuthority, run: toConversationRow(runRead.data.run) };
    } else if (!route.runId && !route.fresh) {
      const nowMs = Date.parse(now);
      const mine = conversations.find((run) => nowMs - Date.parse(run.startedAt) < TWELVE_HOURS);
      if (mine) resume = { runId: mine.id, sendAuthority: mine.sendAuthority, run: mine };
    }
  }
  // Черновики чата: только своих разговоров и разговора, открытого по ссылке; читается — не ошибка страницы, а чат без черновиков.
  const chatData: NextChatData | undefined = chat ? {
    agents: agentsRead?.status === "available"
      ? chatAgentOptions(agentsRead.data, { runtimeConfigured: runtime.configured, preview, hasDefault: nextAgentsHasDefault() })
      : [],
    drafts: chatDraftsFor(
      chatDraftsRead?.status === "available" ? chatDraftsRead.data.drafts : [],
      runRead?.status === "available" && runRead.data.run.agentKey === key ? runRead.data.drafts : [],
      new Set([...conversations.map((row) => row.id), ...(resume.runId ? [resume.runId] : [])]),
    ),
  } : undefined;
  const [brainRoot, brainFolder] = brainRead ?? [null, null];
  // «Авторежим» есть только у кураторов и живёт на «Обзоре».
  const autopilot = tab === "overview" && isAutopilotKey(key) ? await readAiAgentAutopilot(actor, key) : null;
  const hasCatalog = AI_AGENT_TOOL_GRANTS[key].includes("search_catalog");
  const brainFiles = brainFolder?.status === "available" ? brainFolder.data.items.flatMap((item) => item.document ?? []) : [];
  const failedFiles = brainFiles.filter((file) => file.status === "failed").map((file) => file.id);
  const brain = brainRoot && brainFolder ? {
    root: brainRoot, read: route.folder === "catalog" && !hasCatalog ? { status: "missing" as const } : brainFolder,
    folder: route.folder, featureOn: aiAgentFeatureOn(), hasCatalog,
    requestIds: { upload: randomUUID(), retry: requestIdsFor(failedFiles), company: requestIdsFor(failedFiles), remove: requestIdsFor(brainFiles.map((file) => file.id)) },
  } : undefined;
  const taskAccess = taskComposerAccess(actor);
  // Строка лимита на «Настройках»: расход и резерв из базы (то, что решает приём события); не прочиталось — расход из графика.
  const whatsappCapState = tab === "settings" && runtime.configured && !preview
    ? await readAiAgentWhatsappCap({ staffClient: await createSupabaseServerClient(), actor }, { key, runBudgetUsd: detail.runBudgetUsd })
    : null;

  const bodyProps = {
    detail,
    tab,
    now,
    canEdit,
    canManage,
    preview,
    runtimeConfigured: runtime.configured,
    needsSync,
    digests: digestsRead,
    runs: runsRead,
    runsLimit: route.runsLimit,
    run: runRead,
    runId: route.runId,
    drafts: draftsRead,
    draftsFilter: route.draftsFilter,
    resume,
    conversations,
    canMakeTasks: taskAccess.staff || taskAccess.case,
    viewerMembershipId: actor.membershipId,
    whatsappDailyCapCents: aiAgentsWhatsappDailyCapCents(),
    whatsappCapState,
    chat: chatData,
    brain,
    power,
    autopilot,
    autopilotList: route.autopilotList ?? null,
    // «На одобрение»: у каких ещё агентов роли ждут решения (чужих агентов в списке нет — они не называются).
    elsewhere: tab === "drafts" && agentsRead?.status === "available" ? waitingElsewhere(agentsRead.data, key) : undefined,
  };
  // Тексты по умолчанию — только то, что нужно вкладке (как у `AgentBody`): каталог в файлы для браузера не попадает.
  return <NextAgentPageLazy {...bodyProps} defaults={nextAgentDefaults(key, tab)} />;
}
