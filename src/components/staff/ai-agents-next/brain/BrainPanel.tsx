"use client";

import Link from "next/link";
import { PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { EmptyState, WidgetCard } from "@/components/kit";
import { AiDocumentUpload } from "@/components/staff/ai-agent/AiDocumentUpload";
import type { NextBrain } from "@/components/staff/ai-agents-next/agent-defaults";
import { UndoToast } from "@/components/staff/blocks/UndoToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AI_BRAIN_FOLDER } from "@/lib/ai-agents/brain";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

import { BrainFolders } from "./BrainFolders";
import { BrainHead } from "./BrainHead";
import { BrainList } from "./BrainList";
import { brainCrumbs, brainFolderOf, brainFolders, brainRows, brainSearchable, brainTitle } from "./brain-rows";
import { BrainChanged, useBrainUndo } from "./useBrainUndo";

function Unavailable({ status, here, start }: Readonly<{ status: string; here: string; start: string }>) {
  if (status === "not_ready") return <EmptyState title="Раздел готовится: база ещё не обновлена." />;
  if (status === "missing") return <EmptyState title="Такой папки больше нет." action={<Button variant="outline" asChild><Link href={start} scroll={false}>Открыть «Файлы»</Link></Button>} />;
  return <EmptyState tone="danger" title="Не удалось загрузить папку." action={<Button variant="outline" asChild><a href={here}>Повторить</a></Button>} />;
}

/**
 * «Мозг агента» на «Настройках» (слова заказчика 27.12.2026): всё, что агент знает, — папками, и администратор решает, что он видит.
 * Одна карточка: что это, папки в ряд со своими переключателями, под ними открытая папка и что с ней можно сделать. Папка живёт в адресе
 * (`&folder=`). Форма загрузки стоит на странице всегда, сворачивание только прячет её: размонтированная форма оборвала бы передачу файла.
 * Не принятый файл открывает её снова, а в другой папке говорит об этом строкой: спрятанная ошибка читалась бы как «загружен».
 */
export function BrainPanel({ agentKey, settings }: Readonly<{ agentKey: AiAgentKey; settings: NextBrain }>) {
  const { root, read, folder } = settings;
  const [form, setForm] = useState<"closed" | "open" | "failed">("closed");
  const [search, setSearch] = useState({ folder, text: "" });
  const upload = useRef<HTMLDivElement>(null);
  const uploadId = useId();
  const undo = useBrainUndo();
  const hrefOf = (next: string) => aiAgentHref(agentKey, { tab: "settings", folder: next });
  const section = brainFolderOf(folder);
  const folders = root.status === "available" ? brainFolders(root.data, settings.hasCatalog) : [];
  const failed = root.status !== "available" ? root.status : read.status !== "available" ? read.status : null;
  const rows = read.status === "available" ? brainRows(read.data, agentKey) : [];
  const crumbs = read.status === "available" ? brainCrumbs(read.data) : [];
  const title = brainTitle(folder, crumbs);
  // Поиск живёт, пока открыта та же папка и поле на экране: строк стало мало — поля нет, нет и фильтра.
  const searchable = brainSearchable(rows);
  const query = searchable && search.folder === folder ? search.text : "";

  function chooseFile() {
    setForm("open");
    upload.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  }
  return (
    <WidgetCard
      title="Мозг агента"
      help="Клиентов, чаты, задачи и платежи агент читает прямо из CRM, здесь их нет. Как ему говорить и чего не делать, написано на вкладке «Правила агента»."
      bodyClassName="@container/kb min-w-0"
    >
      <BrainChanged value={undo.changed}>
        <div data-testid="v3-aia-brain" data-folder={folder}>
          <p className="-mt-3 pb-4 t-body-compact text-fg-2">Агент отвечает по тому, что здесь включено. Переключатели действуют только на него и сохраняются сразу.</p>
          {folders.length > 0 ? <BrainFolders agentKey={agentKey} folders={folders} current={section} hrefOf={hrefOf} /> : null}
          {failed === null ? (
            <BrainHead
              title={title}
              crumbs={crumbs}
              section={section}
              hrefOf={hrefOf}
              search={searchable ? <Input type="search" value={query} onChange={(event) => setSearch({ folder, text: event.target.value })} placeholder="Найти в папке" aria-label="Найти в папке" className="w-60" /> : null}
              upload={form !== "closed"
                ? <Button variant="outline" aria-controls={uploadId} onClick={() => setForm("closed")}>Закрыть</Button>
                : <Button aria-controls={uploadId} onClick={chooseFile}><PlusIcon aria-hidden="true" />Добавить файл</Button>}
            />
          ) : null}
          {form === "failed" && section !== "files" ? <p role="alert" className="py-3 t-body-compact text-danger">Файл не загрузился. <Link href={hrefOf(AI_BRAIN_FOLDER)} scroll={false} className="text-fg underline underline-offset-4">Посмотреть почему</Link></p> : null}
          <div ref={upload} id={uploadId} hidden={form === "closed" || section !== "files"} className="py-3">
            <AiDocumentUpload requestId={settings.requestIds.upload} replace={null} cancelHref={hrefOf(folder)} featureOn={settings.featureOn} agentKey={agentKey} onResult={(saved) => setForm((now) => (saved ? (now === "failed" ? "open" : now) : "failed"))} />
          </div>
          {failed !== null || read.status !== "available"
            ? <Unavailable status={failed ?? "unavailable"} here={hrefOf(folder)} start={hrefOf(AI_BRAIN_FOLDER)} />
            : <BrainList key={folder} agentKey={agentKey} title={title} brain={read.data} rows={rows} query={query} settings={settings} hrefOf={hrefOf} />}
        </div>
      </BrainChanged>
      <p role="status" aria-live="polite" className="sr-only">{undo.message}</p>
      <UndoToast items={undo.items} onHold={undo.hold} />
    </WidgetCard>
  );
}
