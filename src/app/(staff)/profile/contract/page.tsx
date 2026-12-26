import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Icon } from "@/components/icons";
import { ContractBuilder } from "@/components/staff/contract/ContractBuilder";
import { PartShell } from "@/components/staff/PartShell";
import { isStaffPreview, staffPresentationCan } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { getPlatformSalesLead } from "@/lib/platform-sales";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";
import { teamChatUuid as uuid } from "@/lib/platform-team-chat";
import { contractDefaults } from "@/lib/v3/contract-fields";
import { readLeadSaleConditions } from "@/lib/v3/lead-sale-conditions-source";
import { v3SectionTitle } from "@/lib/v3/navigation";

export const dynamic = "force-dynamic";
type SearchParams = Promise<{ id?: string | string[] }>;

/** Вкладка называет запись, «Лид», как у карточки лида. */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return { title: v3SectionTitle("/profile", await searchParams) };
}

/** «Договор» клиента: данные берутся из лида и «Условий продажи», паспорт вводит сотрудник. */
export default async function ContractPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireV3PageActor("/profile");
  if (isStaffPreview(actor) || !staffPresentationCan(actor, "sales.read")) redirect("/access-denied?from=%2Fprofile");
  const { id } = await searchParams;
  const leadId = typeof id === "string" && uuid(id) ? id : null;
  if (!leadId) notFound();
  const [lead, conditions] = await Promise.all([getPlatformSalesLead(actor, leadId), readLeadSaleConditions(actor, leadId)]);
  if (!lead) notFound();
  const defaults = contractDefaults({ lead, conditions, today: dayInOrganizationTimezone(new Date()) });
  return (
    <PartShell title="Договор" width="narrow" testId="v3-contract"
      back={<Link href={`/profile?id=${leadId}`} className="inline-flex min-h-11 items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
        <Icon name="arrow-left" size={16} />{lead.clientDisplayName ?? "Лид"}
      </Link>}>
      <ContractBuilder leadId={leadId} defaults={defaults} />
    </PartShell>
  );
}
