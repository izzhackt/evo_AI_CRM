"use client";

import { ClockIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { formatWaitShort, waitSpoken, waitTone, waitingMinutes } from "@/lib/v3/inbox-wait";

const TICK_MS = 60_000;

/**
 * Сколько клиент ждёт ответа: «14 мин» / «2 ч» / «3 д». Нейтральный до 15 минут, жёлтый с 15-й, красный с 30-й
 * (решение владельца 11.12.2026, круглые сутки). Цвет подкреплён словом для читалки. Обновляется раз в минуту из
 * `since` (ISO) без запросов к серверу. `lead` - слова перед сроком («Ждёт ответа»), если места достаточно.
 * `nowMs` - только для тестов и первой отрисовки.
 */
export function InboxWaitBadge({ since, title, lead, nowMs, className }: Readonly<{
  since: string;
  title?: string;
  lead?: React.ReactNode;
  nowMs?: number;
  className?: string;
}>) {
  const [now, setNow] = useState(() => nowMs ?? Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const minutes = waitingMinutes(since, now);
  if (minutes === null) {
    return <Badge variant="neutral" title={title} className={className}>{lead ?? "Ждёт ответа"}</Badge>;
  }
  const tone = waitTone(minutes);
  return (
    <Badge variant={tone} title={title} className={className} data-testid="v3-inbox-wait" data-tone={tone} suppressHydrationWarning>
      <ClockIcon aria-hidden="true" />
      {lead ? <span aria-hidden="true">{lead}</span> : null}
      <span aria-hidden="true">{formatWaitShort(minutes)}</span>
      <span className="sr-only">{waitSpoken(minutes)}</span>
    </Badge>
  );
}
