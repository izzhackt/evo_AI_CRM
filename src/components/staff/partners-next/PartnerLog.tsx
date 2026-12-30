"use client";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { formatDateTimeRu } from "@/lib/v3/ai-agents-view";
import { B2B_LOG_LABELS, type B2bLogEntry } from "@/lib/v3/b2b";

/** Кто и что делал с партнёром — в выезжающей панели, не на основном экране. */
export function PartnerLog({ log, nowIso }: Readonly<{ log: readonly B2bLogEntry[]; nowIso: string }>) {
  return (
    <Sheet>
      <SheetTrigger asChild><Button variant="ghost">Журнал</Button></SheetTrigger>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader><SheetTitle>Журнал</SheetTitle></SheetHeader>
        {log.length === 0 ? <p className="t-body-compact px-5 py-4 text-fg-3">Действий пока нет.</p> : (
          <ol className="grid gap-2 overflow-y-auto px-5 py-4" tabIndex={0} aria-label="Действия по партнёру">
            {log.map((entry) => (
              <li key={`${entry.at}-${entry.action}`} className="t-body-compact text-fg">
                <span className="block">{B2B_LOG_LABELS[entry.action] ?? "Изменение"}</span>
                <span className="t-caption text-fg-3">
                  {[formatDateTimeRu(entry.at, nowIso), entry.actorName ?? (entry.action.startsWith("b2b.agent.") ? "агент" : "система")].join(" · ")}
                </span>
              </li>
            ))}
          </ol>
        )}
      </SheetContent>
    </Sheet>
  );
}
