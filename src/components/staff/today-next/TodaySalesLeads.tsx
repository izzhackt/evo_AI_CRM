"use client";

import { useEffect, useState } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { DetailSheet } from "@/components/kit/DetailSheet";
import { Button } from "@/components/ui/button";
import type { SalesLead } from "@/lib/v3/today-sales";
import { loadSalesLeadsAction } from "@/lib/v3/today-sales-actions";
import type { SalesLeadsQuery } from "@/lib/v3/today-sales-source";

import { formatQueueDay } from "../queue/due-bucket";

/** Что уже прочитано и каким запросом (`key`): пока ключ отстаёт от нужного, список «загружается». `next` — откуда читать дальше. */
type Loaded = Readonly<{ key: string; total: number; rows: readonly SalesLead[]; next: number; failed: boolean }>;
const EMPTY: Loaded = { key: "", total: 0, rows: [], next: 0, failed: false };

/**
 * Лиды за числом: имя (на карточку), этап, ответственный, дата. Читаются по нажатию, порциями по 50. Ключ панели в карточке —
 * сам отбор, поэтому другое число открывает чистый список.
 */
export function TodaySalesLeads({ query, title, description, today, onClose }: Readonly<{
  query: SalesLeadsQuery;
  title: string;
  description: string;
  today: string;
  onClose: () => void;
}>) {
  // Отбор зафиксирован на время жизни панели (её ключ в карточке — сам отбор): перерисовка карточки не читает список заново.
  const [filter] = useState(query);
  const [loaded, setLoaded] = useState<Loaded>(EMPTY);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const key = `${offset}:${attempt}`;
  useEffect(() => {
    let current = true;
    const failed = () => { if (current) setLoaded((before) => ({ ...before, key, failed: true })); };
    loadSalesLeadsAction({ ...filter, offset }).then((read) => {
      if (!current) return;
      if (read.status !== "ok") return failed();
      setLoaded((before) => {
        const kept = offset === 0 ? [] : before.rows;
        const seen = new Set(kept.map((lead) => lead.id));
        // Новый лид между порциями сдвигает список на строку: уже показанная второй раз не добавляется.
        return { key, total: read.total, rows: [...kept, ...read.rows.filter((lead) => !seen.has(lead.id))], next: offset + read.rows.length, failed: false };
      });
    }, failed);
    return () => { current = false; };
  }, [filter, offset, key]);
  const loading = loaded.key !== key;
  return (
    <DetailSheet title={title} description={description} open onOpenChange={(open) => { if (!open) onClose(); }}>
      <ul aria-label={title} className="divide-y divide-border" data-sales-leads="">
        {loaded.rows.map((lead) => (
          <li key={lead.id} className="flex flex-col py-1">
            <span className="flex items-baseline justify-between gap-3">
              <IntentPrefetchLink href={lead.href} className="inline-flex min-h-11 min-w-0 items-center truncate t-item text-fg underline underline-offset-4">{lead.name}</IntentPrefetchLink>
              <time dateTime={lead.createdDay} className="shrink-0 t-meta tabular-nums text-fg-3">{formatQueueDay(lead.createdDay, today)}</time>
            </span>
            <span className="t-meta text-fg-3">{[lead.stage, lead.owner ?? "Без ответственного"].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
      {loading ? <p role="status" className="py-3 t-body-compact text-fg-3">Загружаем…</p> : null}
      {!loading && loaded.failed ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 py-3 t-body-compact text-danger">
          Список не прочитался.
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Повторить</Button>
        </p>
      ) : null}
      {!loading && !loaded.failed && loaded.next > offset && loaded.next < loaded.total ? (
        <Button variant="outline" className="mt-2" onClick={() => setOffset(loaded.next)}>Показать ещё</Button>
      ) : null}
    </DetailSheet>
  );
}
