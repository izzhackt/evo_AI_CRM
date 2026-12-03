import { StatusBadge, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { TimelineVideoRow } from "@/lib/timeline-videos-contract";
import { TIMELINE_VIDEO_STATE_WORD, timelineVideoWords as W } from "@/lib/v3/wording";

/** Состояние строки одним словом: источник опубликованного ролика, «Снято» или «Нет видео». */
export function timelineVideoStateKey(row: TimelineVideoRow): string {
  if (!row.video) return "none";
  return row.video.state === "retired" ? "retired" : row.video.sourceKind ?? "none";
}

/** Где стоит ролик: страна, шаг, пункт (текст пункта, не его ключ). */
export function timelineVideoPlaceLine(place: TimelineVideoRow["places"][number]): string {
  return `${place.country} · ${W.step(place.step)} · ${place.item}`;
}

export function buildTimelineVideoColumns(canEdit: boolean, onOpen: (row: TimelineVideoRow) => void): DataTableColumn<TimelineVideoRow>[] {
  const columns: DataTableColumn<TimelineVideoRow>[] = [
    {
      id: "name", accessorFn: (row) => `${row.label.ru} ${row.video?.titleRu ?? ""}`, header: W.name, meta: { mobile: "title" }, enableHiding: false,
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block font-medium text-fg [overflow-wrap:anywhere]">{row.original.video?.titleRu ?? row.original.label.ru}</span>
          {row.original.video && row.original.video.titleRu !== row.original.label.ru
            ? <span className="block t-meta text-fg-3 [overflow-wrap:anywhere]">{row.original.label.ru}</span>
            : null}
        </span>
      ),
    },
    {
      id: "where", accessorFn: (row) => row.places.map(timelineVideoPlaceLine).join(" "), header: W.where,
      cell: ({ row }) => row.original.inTimeline ? (
        <span className="grid min-w-0 gap-1">
          {row.original.places.map((place, index) => (
            <span key={index} className="line-clamp-2 t-body-compact text-fg-2 [overflow-wrap:anywhere]">{timelineVideoPlaceLine(place)}</span>
          ))}
        </span>
      ) : <span className="t-body-compact text-fg-2">{W.notInTimeline}</span>,
    },
    {
      id: "state", accessorFn: (row) => TIMELINE_VIDEO_STATE_WORD[timelineVideoStateKey(row)] ?? "", header: W.state,
      cell: ({ row }) => {
        const key = timelineVideoStateKey(row.original);
        return <StatusBadge tone={key === "none" || key === "retired" ? "neutral" : "ok"} label={TIMELINE_VIDEO_STATE_WORD[key] ?? ""} />;
      },
    },
  ];
  if (canEdit) {
    columns.push({
      id: "actions", header: W.actions, enableSorting: false, meta: { label: W.actions, fit: true },
      cell: ({ row }) => {
        const verb = row.original.video?.state === "published" ? W.change : W.open;
        return <Button variant="outline" onClick={() => onOpen(row.original)} aria-label={`${verb}: ${row.original.label.ru}`}>{verb}</Button>;
      },
    });
  }
  return columns;
}
