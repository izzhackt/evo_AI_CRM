import Link from "next/link";

import {
  AI_AGENT_AUTOPILOT_ACTION_LABELS,
  AI_AGENT_AUTOPILOT_REASON_LABELS,
  autopilotSkipLabel,
  type AutopilotRow,
} from "@/lib/ai-agents/autopilot";

/** Что агент сделал (`journal`) или сделает с делом: имя, причина, действие или почему пропустит. */
function doing(row: AutopilotRow, journal: boolean): string {
  const action = AI_AGENT_AUTOPILOT_ACTION_LABELS[row.action];
  if (journal) {
    if (row.outcome === "skipped") return `Пропущено: ${row.skip ? autopilotSkipLabel(row.skip) : "причина не записана"}`;
    return row.outcome === "planned" ? `Вхолостую: ${action.toLowerCase()}` : action;
  }
  return row.skip ? `Пропустит: ${autopilotSkipLabel(row.skip)}` : action;
}

export function AutopilotRows({ rows, journal = false }: Readonly<{ rows: readonly AutopilotRow[]; journal?: boolean }>) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((row, index) => (
        <li key={`${row.caseId}:${row.reason}:${row.action}:${index}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
          <Link href={`/profile?case=${encodeURIComponent(row.caseId)}`} className="t-body-compact font-semibold text-fg underline underline-offset-4">{row.name}</Link>
          <span className="t-body-compact text-fg-2">{AI_AGENT_AUTOPILOT_REASON_LABELS[row.reason]}</span>
          <span className="t-meta ml-auto text-fg-3">{doing(row, journal)}</span>
          {!journal && row.text ? (
            <details className="basis-full">
              <summary className="t-meta cursor-pointer text-fg underline underline-offset-4">Текст напоминания</summary>
              <p className="t-body-compact mt-1 whitespace-pre-line text-fg-2">{row.text}</p>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
