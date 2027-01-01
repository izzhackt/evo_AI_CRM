import { redirect } from "next/navigation";

import { agentGate } from "@/components/staff/ai-agents-next/agent-gate";
import type { PartnerAgentState } from "@/components/staff/partners-next/PartnerCommand";
import { PartnersScreen } from "@/components/staff/partners-next/PartnersScreen";
import { isStaffPreview } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { requirePlatformStaffActor } from "@/lib/platform-guards";
import { nextAgentDefaults } from "@/lib/server/ai-agents/next-defaults";
import { readB2bGmailSend } from "@/lib/server/b2b-gmail-send";
import { aiAgentsRuntimeAvailability } from "@/lib/server/ai-agents/runtime";
import { readAiAgent } from "@/lib/v3/ai-agents-source";
import { b2bFirstPartnerId, b2bHref, b2bOfKind, parseB2bId, parseB2bKind, parseB2bLetters } from "@/lib/v3/b2b";
import { mayAskB2b, readB2bBoard, readB2bCard } from "@/lib/v3/b2b-source";
import { pipelineReturnFor } from "@/lib/v3/pipeline-return";

export const dynamic = "force-dynamic";
export const metadata = { title: "Партнёры" };

const DENIED = "/access-denied?from=%2Fpartners";

/** Состояние агента «Партнёры» для поля «Поручить агенту»; не прочитано — поля нет. */
async function partnerAgent(actor: ActivePlatformActor): Promise<PartnerAgentState | null> {
  const read = await readAiAgent(actor, "b2b");
  if (read.status !== "available") return null;
  const gate = agentGate({
    detail: read.data, canEdit: actor.systemRole === "admin", preview: false,
    runtimeConfigured: aiAgentsRuntimeAvailability().configured,
    defaultHasInstructions: nextAgentDefaults("b2b", "command").hasInstructions,
  });
  return { ready: gate.canRun, note: gate.blockedNote };
}

/**
 * «Партнёры» (B2B, владелец 31.12.2026): организации отдельно от лидов. Администратор и руководитель отдела продаж (01.01.2027);
 * кто это, решает база (миграции «platform_b2b_partners» и «platform_b2b_funnel»), она же проверяет правила исходящих. Поручить
 * агенту может только администратор. Из «Воронки продаж» приходят с `returnTo` — он даёт «← Воронка продаж».
 */
export default async function PartnersPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requirePlatformStaffActor();
  if (!mayAskB2b(actor)) redirect(DENIED);
  const { partner, view, kind: asked, letters: shown, returnTo } = await searchParams;
  const selectedId = parseB2bId(partner);
  const kind = parseB2bKind(asked);
  const letters = parseB2bLetters(shown);
  const readOnly = actor.viewOnly || isStaffPreview(actor);
  const [board, card, agent] = await Promise.all([
    readB2bBoard(actor),
    selectedId ? readB2bCard(actor, selectedId, letters) : Promise.resolve(null),
    readOnly || actor.systemRole !== "admin" ? Promise.resolve(null) : partnerAgent(actor),
  ]);
  // Продавец без роли Sales Manager: право то же, а база отказала.
  if (board.status === "denied") redirect(DENIED);
  // Без адреса открывается первый из списка, и адрес сразу его называет: после «Одобрить» очередь меняется, а открытый партнёр — нет.
  const first = selectedId || board.status !== "ready" ? null : b2bFirstPartnerId(b2bOfKind(board.value.partners, kind));
  if (first) redirect(b2bHref({ partner: first, kind }));
  // Ящик спрашиваем, только когда на карточке письмо ждёт отправки.
  const gmail = !readOnly && card?.status === "ready" && card.value.pending?.channel === "email"
    ? await readB2bGmailSend(actor.organizationId, card.value.partner.id) : null;
  return (
    <PartnersScreen board={board} card={card} selectedId={selectedId} kind={kind} about={view === "about"} gmail={gmail}
      readOnly={readOnly} nowIso={new Date().toISOString()} agent={agent} funnelHref={pipelineReturnFor(actor, returnTo)} />
  );
}
