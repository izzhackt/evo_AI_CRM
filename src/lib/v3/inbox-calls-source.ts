import { staffPresentationCan } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth";
import type { LeadCallsState } from "./telephony-lead-calls.ts";

type Window = Readonly<{ since: string | null; until: string | null }>;
type Reader = (actor: ActivePlatformActor, leadId: string, window: Window, options: Readonly<{ recordings: boolean; refusalIsOff: boolean }>) => Promise<LeadCallsState>;

const readFromDatabase: Reader = async (actor, leadId, window, options) =>
  (await import("./telephony-lead-calls-source.ts")).readLeadCalls(actor, leadId, window, options);

/**
 * Звонки для чата: только у чата с лидом и тому, кто видит продажи (иначе null — чтения нет). База не даёт этот лид —
 * `off` (ничего не рисуется); сбой чтения — `unavailable`: чат работает как прежде.
 */
export async function readInboxLeadCalls(
  actor: ActivePlatformActor,
  leadId: string | null,
  window: Window = { since: null, until: null },
  options: Readonly<{ recordings: boolean }> = { recordings: true },
  read: Reader = readFromDatabase,
): Promise<LeadCallsState | null> {
  if (leadId === null || !staffPresentationCan(actor, "sales.read")) return null;
  try {
    return await read(actor, leadId, window, { ...options, refusalIsOff: true });
  } catch {
    return { status: "unavailable" };
  }
}
