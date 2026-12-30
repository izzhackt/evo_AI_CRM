import { agentGate } from "@/components/staff/ai-agents-next/agent-gate";
import type { PartnerAgentState } from "@/components/staff/partners-next/PartnerCommand";
import { PartnersScreen } from "@/components/staff/partners-next/PartnersScreen";
import { isStaffPreview } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import { requireV3PageActor } from "@/lib/platform-guards";
import { nextAgentDefaults } from "@/lib/server/ai-agents/next-defaults";
import { aiAgentsRuntimeAvailability } from "@/lib/server/ai-agents/runtime";
import { readAiAgent } from "@/lib/v3/ai-agents-source";
import { parseB2bId } from "@/lib/v3/b2b";
import { readB2bBoard, readB2bCard } from "@/lib/v3/b2b-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Партнёры" };

/** Состояние агента «Партнёры» для поля «Поручить агенту»; не прочитано — поля нет. */
async function partnerAgent(actor: ActivePlatformActor, preview: boolean): Promise<PartnerAgentState | null> {
  const read = await readAiAgent(actor, "b2b");
  if (read.status !== "available") return null;
  const gate = agentGate({
    detail: read.data, canEdit: actor.systemRole === "admin" && !preview, preview,
    runtimeConfigured: aiAgentsRuntimeAvailability().configured,
    defaultHasInstructions: nextAgentDefaults("b2b", "command").hasInstructions,
  });
  return { ready: gate.canRun, note: gate.blockedNote };
}

/**
 * «Партнёры» (B2B, владелец 31.12.2026): организации отдельно от воронки продаж. Только настоящий администратор;
 * права и правила исходящих проверяет база (миграция «platform_b2b_partners»).
 */
export default async function PartnersPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireV3PageActor("/partners");
  const { partner } = await searchParams;
  const selectedId = parseB2bId(partner);
  const readOnly = actor.viewOnly || isStaffPreview(actor);
  const [board, card, agent] = await Promise.all([
    readB2bBoard(actor),
    selectedId ? readB2bCard(actor, selectedId) : Promise.resolve(null),
    partnerAgent(actor, readOnly),
  ]);
  return (
    <PartnersScreen board={board} card={card} selectedId={selectedId} readOnly={readOnly} nowIso={new Date().toISOString()}
      agent={agent} />
  );
}
