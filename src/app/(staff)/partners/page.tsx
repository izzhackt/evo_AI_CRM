import { PartnersScreen } from "@/components/staff/partners-next/PartnersScreen";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { b2bFirstPartnerId, parseB2bId } from "@/lib/v3/b2b";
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
  const requestedId = parseB2bId(partner);
  const [board, requested] = await Promise.all([
    readB2bBoard(actor),
    requestedId ? readB2bCard(actor, requestedId) : Promise.resolve(null),
  ]);
  // Без адреса партнёра открыт первый из списка (кто ждёт человека), а не пустая панель.
  const selectedId = requestedId ?? (board.status === "ready" ? b2bFirstPartnerId(board.value.partners) : null);
  const card = requested ?? (selectedId ? await readB2bCard(actor, selectedId) : null);
  return (
    <PartnersScreen board={board} card={card} selectedId={selectedId} readOnly={actor.viewOnly || isStaffPreview(actor)}
      nowIso={new Date().toISOString()} />
  );
}
