import { shortPersonName } from "@/components/staff/queue/person-name";
import { B2B_LOG_LABELS, type B2bLogEntry } from "@/lib/v3/b2b";
import { chatTime } from "@/lib/v3/whatsapp-chat";

import { shortDay } from "./dates";

/** Кто и что делал с партнёром: свёрнуто, пока не спросят. */
export function PartnerLog({ log, nowIso }: Readonly<{ log: readonly B2bLogEntry[]; nowIso: string }>) {
  if (log.length === 0) return null;
  return (
    <details className="px-5 py-2">
      <summary className="t-item min-h-11 cursor-pointer content-center text-fg">Журнал</summary>
      <ol className="grid gap-3 pb-4" aria-label="Действия по партнёру">
        {log.map((entry) => (
          <li key={`${entry.at}-${entry.action}`} className="t-body-compact text-fg">
            <span className="block">{B2B_LOG_LABELS[entry.action] ?? "Изменение"}</span>
            <span className="t-caption text-fg-3" title={entry.actorName ?? undefined}>
              {shortDay(entry.at, nowIso)} {chatTime(entry.at)}, {entry.actorName ? shortPersonName(entry.actorName) : entry.action.startsWith("b2b.agent.") ? "агент" : "система"}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
