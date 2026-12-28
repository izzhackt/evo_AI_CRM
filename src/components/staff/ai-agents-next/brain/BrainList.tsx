"use client";

import { LockIcon } from "lucide-react";
import { useState } from "react";

import { EmptyState } from "@/components/kit";
import type { NextBrain } from "@/components/staff/ai-agents-next/agent-defaults";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AiAgentBrain } from "@/lib/ai-agents/brain";
import type { AiAgentKey } from "@/lib/ai-agents/contract";

import { BrainRowLine } from "./BrainRowLine";
import { BrainSheet } from "./BrainSheet";
import { BrainSwitch } from "./BrainSwitch";
import { brainFolderOf, type BrainRow } from "./brain-rows";

/** Сколько строк видно сразу: страница настроек остаётся короткой. Одну-две лишние строки кнопка не прячет. */
const FIRST = 10;
const HEAD: Readonly<Record<string, readonly [string, string]>> = { files: ["Файл", "Кто видит"], catalog: ["Университет", "Где"] };

/** Закрытая папка: почему всё ниже выключено и где это включить. Вложенную включают тут же: её переключатель остался строкой выше. */
function Closed({ agentKey, self, title }: Readonly<{ agentKey: AiAgentKey; self: AiAgentBrain["self"]; title: string }>) {
  if (!self || (self.visible && !self.locked)) return null;
  // «knowledge.internal» и «knowledge.clients» — тоже разделы, но в ряду папок их нет.
  const nested = !self.locked && (self.kind !== "section" || self.ref.includes("."));
  return (
    <div className="mt-2 flex min-h-11 items-center gap-2.5 rounded-ctl bg-surface-2 px-3 t-body-compact text-fg">
      <LockIcon className="size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 py-2.5">{self.locked ? "Закрыта папка выше, поэтому агент не видит и эту." : `Папка закрыта: агент ничего из неё не видит. ${nested ? "Включите её здесь." : "Включите её переключателем на папке."}`}</p>
      {nested ? <BrainSwitch reader={agentKey} state={self} label={`Агент видит папку «${title}»`} what={`папку «${title}»`} /> : null}
    </div>
  );
}

/** Содержимое открытой папки: по строке на запись. Строка открывается (стрелка), переключатель справа — видит ли это агент. */
export function BrainList({ agentKey, title, brain, rows, query, settings, hrefOf }: Readonly<{
  agentKey: AiAgentKey;
  title: string;
  brain: AiAgentBrain;
  rows: readonly BrainRow[];
  /** Что ищут в папке; поле поиска стоит над списком. */
  query: string;
  settings: NextBrain;
  hrefOf: (folder: string) => string;
}>) {
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState<Readonly<{ id: string | null; open: boolean }>>({ id: null, open: false });
  const section = brainFolderOf(brain.folder);
  const facts = rows.some((row) => row.icon === "fact");
  const [name, note] = facts ? ["Факт", "Что знает агент"] : HEAD[section] ?? ["Название", "Что внутри"];
  const widths = facts ? [25, 55, 20] : [50, 30, 20];

  const needle = query.trim().toLowerCase();
  const found = needle ? rows.filter((row) => `${row.title} ${row.note ?? ""}`.toLowerCase().includes(needle)) : rows;
  const shown = all || needle || found.length <= FIRST + 2 ? found : found.slice(0, FIRST);
  const hidden = found.length - shown.length;
  const opened = rows.find((row) => row.id === sheet.id) ?? null;
  return (
    <div>
      <Closed agentKey={agentKey} self={brain.self} title={title} />
      {rows.length > 0 ? (
        <Table aria-label="Что лежит в папке" className="table-fixed">
          <colgroup>
            <col style={{ width: `${widths[0]}%` }} />
            <col className="hidden @3xl:table-column" style={{ width: `${widths[1]}%` }} />
            <col style={{ width: `${widths[2]}%` }} />
          </colgroup>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="px-3">{name}</TableHead>
              <TableHead className="hidden px-3 @3xl:table-cell">{note}</TableHead>
              <TableHead className="px-3 text-right">{section === "catalog" ? null : "Этот агент видит"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => <BrainRowLine key={row.id} row={row} agentKey={agentKey} requestIds={settings.requestIds} folderHref={hrefOf} onOpen={() => setSheet({ id: row.id, open: true })} />)}
          </TableBody>
        </Table>
      ) : <EmptyState title={section === "files" ? "Файлов пока нет" : "Здесь пока пусто"} description={section === "files" ? "Нажмите «Добавить файл»: прайс, скрипт или памятку. Агент прочитает и начнёт отвечать по ним." : undefined} />}
      {needle && found.length === 0 ? <p role="status" className="px-3 py-3 t-body-compact text-fg-2">Ничего не найдено.</p> : null}
      {hidden > 0 ? <div className="flex items-center border-t border-border px-2 tabular-nums"><Button type="button" variant="link" onClick={() => setAll(true)}>{`Показать ещё ${hidden}`}</Button></div> : null}
      {brain.truncated ? <p className="px-3 py-2 t-meta text-fg-3">Показаны не все записи этой папки.</p> : null}
      <BrainSheet agentKey={agentKey} row={opened} readers={brain.readers} requestIds={settings.requestIds} open={sheet.open && opened !== null} onOpenChange={(open) => setSheet((previous) => ({ ...previous, open }))} />
    </div>
  );
}
