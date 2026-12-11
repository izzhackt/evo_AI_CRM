import type { InboxView } from "@/components/staff/Inbox";
import { leadPaneFiles, type InboxLeadPaneData } from "@/lib/v3/inbox-lead-pane";

import type { LeadPaneModel } from "./LeadPane";

/**
 * Всё, что нужно панели лида открытого чата. Нет открытого чата или данных лида (чат без лида, нет права на продажи,
 * лид не прочитался) — панели нет совсем: пустой колонки и кнопки «Лид» без содержимого не бывает.
 */
export function leadPaneModel(view: InboxView, profileHref: string | null, leadPane: InboxLeadPaneData | null | undefined): LeadPaneModel | null {
  const open = view.selected;
  if (!open || !leadPane) return null;
  return { data: leadPane, files: leadPaneFiles(open.chat.messages), stage: open.chat.stage, profileHref };
}
