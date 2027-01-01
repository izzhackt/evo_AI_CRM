import "server-only";

import { isStaffPreview, staffHasPermission, staffPresentationCan, staffWorksSales } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { getPlatformSalesLead } from "../platform-sales.ts";
import { leadDirectionFromWord, type InboxLeadPaneData } from "./inbox-lead-pane.ts";
import { readLeadChannel } from "./lead-channel-source.ts";
import { readLeadSaleConditions } from "./lead-sale-conditions-source.ts";
import { readSalesEvoRates } from "./sales-evo-rate-source.ts";
import { readLeadInterest } from "./manual-lead-source.ts";

/**
 * Панель лида «WhatsApp» (решение владельца 11.12.2026): четыре чтения по лиду открытого чата идут разом и независимо —
 * сбой одного убирает только его строки (честное «нет»), панель остаётся. Тяжёлого чтения профиля здесь нет. Сотрудник не
 * ведёт продажи или нет лида — панели нет (null), а не пустая.
 */
export async function readInboxLeadPane(actor: ActivePlatformActor, leadId: string): Promise<InboxLeadPaneData | null> {
  if (!staffPresentationCan(actor, "sales.read") || !staffWorksSales(actor)) return null;
  const canEdit = !isStaffPreview(actor) && staffHasPermission(actor, "lead.sales.workflow.manage");
  const [lead, conditions, channel, interest, evoRates] = await Promise.all([
    getPlatformSalesLead(actor, leadId).catch(() => null),
    readLeadSaleConditions(actor, leadId).catch(() => null),
    readLeadChannel(actor, leadId).catch(() => null),
    readLeadInterest(actor, leadId).catch(() => null),
    // Курс нужен только тому, кто правит сумму: вопрос «Оплата больше договора» (№14).
    canEdit ? readSalesEvoRates(actor) : null,
  ]);
  if (lead === null) return null;
  return {
    leadId: lead.leadId,
    workflowVersion: lead.workflowVersion,
    name: lead.clientDisplayName,
    phone: lead.clientPhone,
    owner: lead.currentOwnerDisplayName,
    direction: leadDirectionFromWord(interest),
    channel: channel?.status === "available" ? channel.read : null,
    conditions: conditions && { ...conditions, evoRates },
    canEdit,
    canRemind: !isStaffPreview(actor) && staffHasPermission(actor, "staff.task.create"),
  };
}
