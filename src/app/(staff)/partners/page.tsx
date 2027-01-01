import { redirect } from "next/navigation";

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
  const { partner, view } = await searchParams;
  const selectedId = parseB2bId(partner);
  const [board, card] = await Promise.all([
    readB2bBoard(actor),
    selectedId ? readB2bCard(actor, selectedId) : Promise.resolve(null),
  ]);
  // Без адреса открывается первый из списка, и адрес сразу его называет: после «Одобрить» очередь меняется, а открытый партнёр — нет.
  const first = selectedId || board.status !== "ready" ? null : b2bFirstPartnerId(board.value.partners);
  if (first) redirect(`/partners?partner=${first}`);
  return (
    <PartnersScreen board={board} card={card} selectedId={selectedId} about={view === "about"} readOnly={actor.viewOnly || isStaffPreview(actor)}
      nowIso={new Date().toISOString()} />
  );
}
