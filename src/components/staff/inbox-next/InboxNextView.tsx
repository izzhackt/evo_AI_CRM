import { cn } from "@/lib/utils";

import { LeadPaneAside, LEAD_PANE_COLUMN } from "./lead-pane/LeadPaneFrame";
import { useLeadPaneCollapsed } from "./lead-pane/lead-pane-state";
import { leadPaneModel } from "./lead-pane/lead-pane-model";
import { InboxNextIdle } from "./InboxNextIdle";
import { InboxNextList } from "./InboxNextList";
import { InboxNextThread, type InboxNextThreadProps } from "./InboxNextThread";

/**
 * Рабочая область «WhatsApp» на весь экран (решение владельца 11.12.2026): без карточки и рамки, список 320 px слева,
 * диалог справа (на телефоне один слой: список, затем диалог с «Назад»). Классы `v3-inbox` и `data-inbox-open` —
 * зацепки правил оболочки для телефона (staff.css): область забирает экран между строкой логотипа и вкладками.
 */
export function InboxNextView({ count, ...props }: Readonly<{ count: number | null }> & InboxNextThreadProps) {
  const { view } = props;
  const open = view.selected;
  const hasConversations = view.conversations.length > 0;
  const pane = leadPaneModel(view, props.profileHref, props.leadPane);
  const collapsed = useLeadPaneCollapsed();
  return (
    <div
      className={cn(
        "v3-inbox relative grid min-h-0 flex-1 overflow-hidden bg-surface",
        (open || hasConversations) && "@4xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]",
        pane && !collapsed && LEAD_PANE_COLUMN,
      )}
      data-testid="v3-inbox"
      data-source="supabase-platform"
      data-inbox-open={open ? "" : undefined}
    >
      <InboxNextList view={view} count={count} />
      {open ? <InboxNextThread {...props} /> : hasConversations ? <InboxNextIdle view={view} /> : null}
      {pane ? <LeadPaneAside model={pane} /> : null}
    </div>
  );
}
