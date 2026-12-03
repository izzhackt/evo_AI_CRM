"use client";

import { useCallback, useMemo, useState } from "react";

import { DataTable, DetailSheet, EmptyState, WidgetCard } from "@/components/kit";
import { GuardedBody, useSheetGuard } from "@/components/staff/admin-next/SheetGuard";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { TimelineVideoForm } from "@/components/staff/settings/TimelineVideoForm";
import { TimelineVideoRetire } from "@/components/staff/settings/TimelineVideoRetire";
import type { TimelineVideoRow, TimelineVideosRead } from "@/lib/timeline-videos-contract";
import { timelineVideoWords as W } from "@/lib/v3/wording";
import { buildTimelineVideoColumns, timelineVideoPlaceLine } from "./timeline-video-columns";

/**
 * «Настройки → Видео» (миграция 390): каждый ключ видео из JSON пути - строка с «Где» (страна, шаг, пункт) и состоянием. Ключ
 * вручную не вводится и на экран не выводится. Панель: названия ru/ky и файл mp4 или ссылка; «Снять» у опубликованного. Пишет
 * только системный администратор вне просмотра роли (база отвечает 42501 остальным). Идущую загрузку панель не закрывает.
 */
export function TimelineVideosNext({ read, readOnly }: Readonly<{ read: TimelineVideosRead; readOnly: boolean }>) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const onLockedChange = useCallback((value: boolean) => setLocked(value), []);
  const guard = useSheetGuard();
  const canEdit = read.status === "ok" && !readOnly;
  const onOpen = useCallback((row: TimelineVideoRow) => setOpenKey(row.videoKey), []);
  const columns = useMemo(() => buildTimelineVideoColumns(canEdit, onOpen), [canEdit, onOpen]);

  if (read.status !== "ok") {
    const line = read.status === "forbidden" ? W.forbidden : read.status === "not_ready" ? W.notReady : W.unavailable;
    return (
      <WidgetCard headingLevel={3} title={W.title} bodyClassName="grid gap-3">
        <p role="alert" className="t-body-compact text-fg">{line}</p>
      </WidgetCard>
    );
  }
  const open = read.rows.find((row) => row.videoKey === openKey) ?? null;
  return (
    <div className="grid min-w-0 gap-4" data-testid="v3-settings-timeline-videos">
      <p className="max-w-prose t-body-compact text-fg-2">{W.intro}</p>
      {readOnly ? <p className="t-meta text-fg-3">{W.readOnly}</p> : null}
      <DataTable
        label={W.list}
        data={read.rows}
        columns={columns}
        getRowId={(row) => row.videoKey}
        getRowLabel={(row) => row.video?.titleRu ?? row.label.ru}
        onRowClick={canEdit ? onOpen : undefined}
        searchPlaceholder={W.search}
        columnMenu={false}
        pageSize={25}
        empty={<EmptyState title={W.empty} />}
      />
      <DetailSheet
        onEscapeKeyDown={sheetEscape}
        open={open !== null}
        onOpenChange={(next) => { if (!next && guard.allowClose(locked)) setOpenKey(null); }}
        title={open ? open.video?.titleRu ?? open.label.ru : W.title}
        description={open?.places.map(timelineVideoPlaceLine).join("; ") || undefined}
      >
        <GuardedBody guard={guard}>
          {open ? (
            <div className="grid gap-6">
              {open.inTimeline ? <TimelineVideoForm key={open.videoKey} row={open} onLockedChange={onLockedChange} /> : <p className="t-body-compact text-fg-2">{W.notInTimeline}</p>}
              {open.video?.state === "published" ? <TimelineVideoRetire key={`retire-${open.videoKey}`} videoKey={open.videoKey} onLockedChange={onLockedChange} /> : null}
              {open.video ? (
                <p className="t-meta text-fg-3">
                  {W.updated(new Date(open.video.updatedAt).toLocaleString("ru-RU", { timeZone: "Asia/Bishkek" }), open.video.updatedByDisplayName)}
                </p>
              ) : null}
            </div>
          ) : null}
        </GuardedBody>
      </DetailSheet>
    </div>
  );
}
