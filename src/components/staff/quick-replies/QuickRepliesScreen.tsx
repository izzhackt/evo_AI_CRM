"use client";

import { useState } from "react";

import { EmptyState, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterBySearch } from "@/lib/search-match";
import type { AiAutoPackages } from "@/lib/v3/ai-auto-packages";
import type { QuickReplyPackage, QuickReplyPackages } from "@/lib/v3/quick-reply-packages";
import { HiddenPackages } from "./HiddenPackages";
import { PackageEditor } from "./PackageEditor";
import { PackageRow } from "./PackageRow";

/**
 * «Быстрые ответы»: один список пакетов. В WhatsApp их находит «/» по названию. Администратор правит общие; у сотрудника
 * продаж правка общего сохраняется как его копия (владелец 29.12.2026).
 */
export function QuickRepliesScreen({ data, auto = null, readOnly }: Readonly<{
  data: QuickReplyPackages | null;
  /** Отметки «для автоответа» — приходят только администратору. */
  auto?: AiAutoPackages | null;
  readOnly: boolean;
}>) {
  const [query, setQuery] = useState("");
  // Разрешают только то, что на экране: отпечаток содержимого берётся вместе с пакетом в момент открытия окна.
  const [open, setOpen] = useState<{ pack: QuickReplyPackage | null; version: string | null } | null>(null);
  const night = open?.pack ? auto?.items[open.pack.id] ?? null : null;
  const canEdit = Boolean(data?.canEdit) && !readOnly;
  const shown = data ? filterBySearch(data.packages, query, (pack) => [pack.title, pack.body]) : [];
  return (
    <PageShell
      title="Быстрые ответы" width="narrow" testId="v3-quick-replies" count={data?.packages.length ?? null}
      help="В чате наберите «/» и название: текст встанет в поле, файлы приложатся."
      actions={canEdit ? <Button type="button" onClick={() => setOpen({ pack: null, version: null })}>Новый пакет</Button> : null}
      toolbar={data && data.packages.length > 0
        ? <Input type="search" aria-label="Поиск по пакетам" placeholder="Поиск" value={query} onChange={(event) => setQuery(event.target.value)} />
        : null}
    >
      {!data ? <p role="alert" className="t-body text-danger">Не удалось загрузить ответы. Обновите страницу.</p> : null}
      {data && data.packages.length === 0 ? <EmptyState title="Пока нет пакетов" /> : null}
      {data && data.packages.length > 0 && shown.length === 0 ? <EmptyState title="Ничего не нашлось" /> : null}
      {shown.length > 0 ? (
        // Элемент сетки по умолчанию не уже своего текста: без `min-w-0` длинная строка растягивала список на всю свою длину.
        <ul className="min-w-0 divide-y divide-border rounded-card border border-border bg-surface">
          {shown.map((pack) => (
            <PackageRow key={pack.id} pack={pack} night={auto?.items[pack.id] ?? null} disabled={!canEdit} onOpen={() => setOpen({ pack, version: auto?.items[pack.id]?.version ?? null })} />
          ))}
        </ul>
      ) : null}
      {canEdit && data ? <HiddenPackages hidden={data.hidden} /> : null}
      {open ? (
        <PackageEditor key={open.pack?.id ?? "new"} pack={open.pack} night={night ? { ...night, version: open.version } : null}
          stale={night !== null && (night.version ?? null) !== open.version} canEditShared={Boolean(data?.canEditShared)} onClose={() => setOpen(null)} />
      ) : null}
    </PageShell>
  );
}
