"use client";

import { ChevronRightIcon, FileTextIcon } from "lucide-react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { StatusBadge } from "@/components/kit";
import { INTERACTIVE } from "@/components/kit/DataTableParts";
import { AiActionForm } from "@/components/staff/ai-agent/AiActionForm";
import { STATUS_TONE } from "@/components/staff/ai-agent-next/AiDocumentSheet";
import type { AiDocumentRequestIds } from "@/components/staff/ai-agent-next/ai-agent-next-types";
import { FolderPicture } from "@/components/staff/blocks/FolderPicture";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { retryAiDocumentAction } from "@/lib/platform-ai-agent-actions";
import { AI_PERSONAL_DOCUMENT_CODE, documentStatus } from "@/lib/v3/ai-agent";
import { cn } from "@/lib/utils";

import { BrainSwitch } from "./BrainSwitch";
import type { BrainRow } from "./brain-rows";

/** Что за запись: папка, страница или тип файла. У фактов и университетов все строки одного вида — знака у них нет. */
function RowSign({ row }: Readonly<{ row: BrainRow }>) {
  if (row.icon === "fact" || row.icon === "university") return null;
  if (row.icon === "folder") return <span className="grid w-11 shrink-0 place-items-center"><FolderPicture tone={row.seen ? row.tone : "closed"} size="sm" /></span>;
  return <span aria-hidden={row.tag ? undefined : "true"} className="grid h-6 w-11 shrink-0 place-items-center rounded-nav bg-bg t-meta text-fg-2">{row.tag ?? <FileTextIcon className="size-4" />}</span>;
}

/** Файл ещё не прочитан: его состояние, а если прочитать не вышло (его самого или новую версию) — «Повторить» тут же. */
function RowState({ row, requestIds }: Readonly<{ row: BrainRow; requestIds: AiDocumentRequestIds }>) {
  const renewed = row.successor?.status === "failed" ? row.successor : null;
  const document = renewed ?? row.document;
  if (!document || document.status === "ready") return null;
  const { label, tone } = documentStatus(document);
  const retry = document.status === "failed" && document.errorCode !== AI_PERSONAL_DOCUMENT_CODE ? requestIds.retry[document.id] : undefined;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <StatusBadge tone={STATUS_TONE[tone]} label={renewed ? "Новая версия не прочиталась" : label} />
      {retry ? <AiActionForm requestId={retry} action={retryAiDocumentAction} fields={{ document_id: document.id, expected_version: String(document.rowVersion) }} label="Повторить" pendingLabel="Повторяю…" buttonClassName="min-h-11 t-label text-fg underline underline-offset-4" messages={{ saved: "Файл снова в очереди." }} /> : null}
    </span>
  );
}

/** Строка папки: знак, имя и состояние; кто видит или что внутри, со стрелкой «открывается»; справа — видит ли это агент. */
export function BrainRowLine({ row, agentKey, requestIds, folderHref, onOpen }: Readonly<{
  row: BrainRow;
  agentKey: AiAgentKey;
  requestIds: AiDocumentRequestIds;
  folderHref: (folder: string) => string;
  onOpen: () => void;
}>) {
  const href = row.folder !== null ? folderHref(row.folder) : row.href;
  const title = cn("flex min-h-11 min-w-0 items-center gap-3 text-left font-medium underline-offset-4 hover:underline", row.seen ? "text-fg hover:text-fg" : "text-fg-3 hover:text-fg-3");
  const name = <><RowSign row={row} /><span className="min-w-0 truncate" title={row.title}>{row.title}</span></>;
  return (
    <TableRow
      className="group cursor-pointer"
      data-testid="v3-aia-brain-row"
      data-row={row.id}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest(INTERACTIVE)) return;
        event.currentTarget.querySelector<HTMLElement>("[data-queue-open]")?.click();
      }}
    >
      <TableCell className="px-3 py-0">
        <span className="flex min-w-0 items-center gap-3">
          {href !== null
            ? <IntentPrefetchLink href={href} scroll={row.folder !== null ? false : undefined} data-queue-open="" className={title}>{name}</IntentPrefetchLink>
            : <Button type="button" variant="ghost" onClick={onOpen} data-queue-open="" className={cn(title, "shrink justify-start rounded-none border-0 px-0 hover:bg-transparent active:scale-100")}>{name}</Button>}
          <RowState row={row} requestIds={requestIds} />
        </span>
      </TableCell>
      <TableCell className={cn("hidden px-3 py-0 @3xl:table-cell", row.seen ? "text-fg-2" : "text-fg-3")}>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate" title={row.icon === "fact" ? row.note ?? undefined : undefined}>{row.note ?? "Открыть"}</span>
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3 group-hover:text-fg" />
        </span>
      </TableCell>
      <TableCell className="px-3 py-0">
        <span className="flex min-h-11 items-center justify-end">
          {row.toggle ? <BrainSwitch reader={agentKey} state={row.toggle} label={`Агент видит: ${row.title}`} what={row.icon === "folder" ? `папку «${row.title}»` : `«${row.title}»`} word /> : null}
        </span>
      </TableCell>
    </TableRow>
  );
}
