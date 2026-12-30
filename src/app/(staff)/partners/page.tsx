import { PartnersScreen } from "@/components/staff/partners-next/PartnersScreen";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { parseB2bId } from "@/lib/v3/b2b";
import { readB2bBoard, readB2bCard } from "@/lib/v3/b2b-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Партнёры" };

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
  const [board, card] = await Promise.all([
    readB2bBoard(actor),
    selectedId ? readB2bCard(actor, selectedId) : Promise.resolve(null),
  ]);
  return (
    <PartnersScreen board={board} card={card} selectedId={selectedId} readOnly={actor.viewOnly || isStaffPreview(actor)}
      nowIso={new Date().toISOString()} />
  );
}
