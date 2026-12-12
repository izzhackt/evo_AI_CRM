"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import type { StagePhase } from "@/lib/v3/stages";
import { leadPaneRows, type InboxLeadPaneData, type LeadPaneFile } from "@/lib/v3/inbox-lead-pane";

import { LeadPaneContact } from "./LeadPaneContact";
import { LeadPaneDeal } from "./LeadPaneDeal";
import { LeadPaneFiles } from "./LeadPaneFiles";
import { LeadPaneRemind } from "./LeadPaneRemind";

export type LeadPaneModel = Readonly<{
  data: InboxLeadPaneData;
  files: readonly LeadPaneFile[];
  stage: Readonly<{ label: string; phase: StagePhase | null }> | null;
  profileHref: string | null;
}>;

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="border-t border-border first:border-t-0">
      <h3 className="pt-3 t-section text-fg">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Панель лида справа от чата «WhatsApp» (решение владельца 11.12.2026): контакт и сделка с правкой на месте, «Напомнить через
 * 2 дня», файлы чата. Ничего не читает сама: данные дала страница. После записи значение обновляется сразу, а страница
 * перечитывается (шапка чата и вторая копия панели видят то же). Нет значения и нет права править — строки нет.
 */
export function LeadPane({ model, header }: Readonly<{ model: LeadPaneModel; header?: ReactNode }>) {
  const router = useRouter();
  const [view, setView] = useState(model.data);
  const [seen, setSeen] = useState(model.data);
  if (seen !== model.data) { setSeen(model.data); setView(model.data); }
  const rows = leadPaneRows(view);
  const patch = (next: Partial<InboxLeadPaneData>) => { setView((current) => ({ ...current, ...next })); router.refresh(); };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="v3-lead-pane">
      {header}
      <div tabIndex={0} role="region" aria-label="Данные лида" className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {rows.contact.length > 0 ? <Section title="Контакт"><LeadPaneContact data={view} rows={rows.contact} onChange={patch} /></Section> : null}
        {rows.deal.length > 0 || model.stage ? (
          <Section title="Сделка">
            <LeadPaneDeal leadId={view.leadId} conditions={view.conditions} rows={rows.deal} stage={model.stage} profileHref={model.profileHref}
              onSaved={(conditions) => patch({ conditions })} />
          </Section>
        ) : null}
        {view.canRemind ? <div className="border-t border-border py-3"><LeadPaneRemind leadId={view.leadId} version={view.workflowVersion} name={view.name} /></div> : null}
        <LeadPaneFiles files={model.files} />
      </div>
    </div>
  );
}
