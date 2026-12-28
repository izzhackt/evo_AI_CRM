"use client";

import Link from "next/link";

import { DetailSheet } from "@/components/kit";
import type { AiDocumentRequestIds } from "@/components/staff/ai-agent-next/ai-agent-next-types";
import { ASSISTANT_TITLE } from "@/components/staff/ai-agents-next/NextHubHeader";
import { Button } from "@/components/ui/button";
import type { AiBrainReader } from "@/lib/ai-agents/brain";
import type { AiAgentKey } from "@/lib/ai-agents/contract";

import { BrainFileActions } from "./BrainFileActions";
import { BrainSwitch } from "./BrainSwitch";
import type { BrainRow } from "./brain-rows";

/** «Кто видит»: все агенты и помощник в чате одним списком — файл включают и выключают каждому, не заходя к нему в настройки. */
function BrainReaders({ agentKey, row, file, readers }: Readonly<{ agentKey: AiAgentKey; row: BrainRow; file: string; readers: readonly AiBrainReader[] }>) {
  return (
    <section aria-label="Кто видит этот файл" data-testid="v3-aia-brain-readers">
      <h3 className="t-item text-fg">Кто видит этот файл</h3>
      <p className="t-body-compact text-fg-2">Выключенный агент по нему не отвечает. Сохраняется сразу.</p>
      <ul className="mt-2">
        {readers.map((reader) => {
          const title = reader.title ?? ASSISTANT_TITLE;
          const note = reader.closed ? "закрыты все файлы" : reader.key === agentKey ? "этот агент" : null;
          return (
            <li key={reader.key} className="flex min-h-11 items-center gap-3 border-b border-border t-body-compact text-fg last:border-b-0">
              <span className="min-w-0 flex-1">{title}{note ? <span className="text-fg-3"> · {note}</span> : null}</span>
              <BrainSwitch reader={reader.key} state={{ kind: "document", ref: file, visible: !reader.closed && !row.hiddenFor.includes(reader.key), locked: reader.closed }} label={`Видит файл: ${title}`} word />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Панель записи: у файла — кто его видит и что с ним можно сделать; у факта — весь текст и где его меняют. */
export function BrainSheet({ agentKey, row, readers, requestIds, open, onOpenChange }: Readonly<{
  agentKey: AiAgentKey;
  row: BrainRow | null;
  readers: readonly AiBrainReader[];
  requestIds: AiDocumentRequestIds;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>) {
  return (
    <DetailSheet title={row?.title ?? "Запись"} description={row?.about ?? undefined} open={open} onOpenChange={onOpenChange}>
      {row?.document ? (
        <div className="grid gap-7">
          <BrainReaders agentKey={agentKey} row={row} file={row.document.id} readers={readers} />
          <BrainFileActions key={row.document.id} document={row.document} successor={row.successor} requestIds={requestIds} />
        </div>
      ) : row ? (
        <div className="grid gap-4">
          <p className="t-body text-fg whitespace-pre-line">{row.note}</p>
          <div><Button variant="outline" asChild><Link href="/knowledge?section=facts">Изменить этот факт</Link></Button></div>
        </div>
      ) : null}
    </DetailSheet>
  );
}
