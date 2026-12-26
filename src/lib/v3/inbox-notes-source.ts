import "server-only";

import { readCaseNotes } from "@/lib/platform-case-notes";
import { staffPresentationCan } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import type { InboxNote } from "@/lib/v3/inbox-notes";

/** Последние заметки по лиду для ленты чата. Нет лида, права или сбой — пусто: переписка остаётся. */
export async function readInboxLeadNotes(actor: ActivePlatformActor, leadId: string | null): Promise<readonly InboxNote[]> {
  if (leadId === null || !staffPresentationCan(actor, "sales.read")) return [];
  try {
    const page = await readCaseNotes(actor, { leadId, studentCaseId: null }, { limit: 50 });
    return Object.freeze(page.rows.map((row) => Object.freeze({
      id: row.caseNoteId, at: row.createdAt, author: row.authorDisplayName, body: row.body,
    })));
  } catch {
    return [];
  }
}
