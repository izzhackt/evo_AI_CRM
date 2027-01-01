"use client";

import { useEffect, useRef, useState } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SalesLead } from "@/lib/v3/today-sales";
import { loadSalesLeadsAction } from "@/lib/v3/today-sales-actions";
import type { SalesLeadsQuery } from "@/lib/v3/today-sales-source";

import { formatQueueDay } from "../queue/due-bucket";
import { QUEUE_QUIET_LINK } from "../queue/QueueStates";
import { TodayViewLink } from "./TodayViewLink";

/** Что уже прочитано и каким запросом (`key`): пока ключ отстаёт от нужного, список «загружается». `next` — откуда читать дальше. */
type Loaded = Readonly<{ key: string; total: number; rows: readonly SalesLead[]; next: number; failed: boolean }>;
const EMPTY: Loaded = { key: "", total: 0, rows: [], next: 0, failed: false };
/** Пока идёт чтение, кнопка не `disabled`, а `aria-disabled`: остаётся на месте и не теряет фокус. */
const BUSY = "w-fit aria-disabled:bg-surface-2 aria-disabled:text-fg-3";

/**
 * Лиды за числом на месте «Сегодня» (правых боковых панелей не делаем, слово владельца 01.01): имя (на карточку), этап,
 * ответственный, дата. Читаются порциями по 50. Ключ списка в карточке — сам отбор, поэтому другое число открывает чистый список.
 */
export function TodaySalesLeads({ query, title, description, today, back }: Readonly<{
  query: SalesLeadsQuery;
  title: string;
  description: string;
  today: string;
  /** Адрес той же страницы без списка. */
  back: string;
}>) {
  // Отбор зафиксирован на время жизни списка: перерисовка карточки не читает его заново.
  const [filter] = useState(query);
  const [loaded, setLoaded] = useState<Loaded>(EMPTY);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const section = useRef<HTMLElement>(null);
  /** С какой строки продолжить клавиатуре, если нажатая кнопка после чтения исчезнет. */
  const resume = useRef<number | null>(null);
  const key = `${offset}:${attempt}`;
  // Число, на которое нажали, сменилось списком: клавиатура и читалка начинают с его заголовка.
  useEffect(() => { heading.current?.focus(); }, []);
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
  // Пока читается следующая порция, `next` уже равен новому `offset`.
  const more = loaded.next < loaded.total && (loading ? loaded.next > 0 : loaded.next > offset);
  useEffect(() => {
    const from = resume.current;
    if (loading || from === null) return;
    resume.current = null;
    if (document.activeElement === document.body) (section.current?.querySelectorAll<HTMLElement>("tbody a")[from] ?? heading.current)?.focus();
  }, [loading]);
  function press() {
    if (loading) return;
    resume.current = loaded.rows.length;
    if (loaded.failed) setAttempt((value) => value + 1);
    else setOffset(loaded.next);
  }
  // У одного человека и у ничьих ответственный во всех строках один: он назван в подписи, а не колонкой.
  const withOwner = filter.owner === null && !filter.unowned;
  return (
    <section ref={section} aria-labelledby="today-sales-list" className="v3-soft-card flex min-w-0 flex-col gap-3 p-4" data-sales-list={filter.step}>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <TodayViewLink href={back} className={QUEUE_QUIET_LINK}>← Назад</TodayViewLink>
        <h2 id="today-sales-list" ref={heading} tabIndex={-1} className="t-section text-fg">{title}</h2>
        <p className="t-meta text-fg-3">{description}</p>
      </header>
      {loaded.rows.length ? (
        <Table aria-labelledby="today-sales-list">
          <TableHeader>
            <TableRow>
              <TableHead>Клиент</TableHead><TableHead>Этап</TableHead>{withOwner ? <TableHead>Ответственный</TableHead> : null}<TableHead>Создан</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loaded.rows.map((lead) => (
              <TableRow key={lead.id}>
                <TableCell className="py-0">
                  <IntentPrefetchLink href={lead.href} className="inline-flex min-h-11 items-center t-item text-fg underline underline-offset-4">{lead.name}</IntentPrefetchLink>
                </TableCell>
                <TableCell>{lead.stage}</TableCell>
                {withOwner ? <TableCell>{lead.owner ?? "Без ответственного"}</TableCell> : null}
                <TableCell className="whitespace-nowrap tabular-nums"><time dateTime={lead.createdDay}>{formatQueueDay(lead.createdDay, today)}</time></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
      {loading && !loaded.failed && !more ? <p role="status" className="py-3 t-body-compact text-fg-3">Загружаем…</p> : null}
      {/* Одна кнопка на «ещё» и «повторить»: она не пропадает на время чтения и после сбоя. */}
      {loaded.failed || more ? (
        <div className="flex flex-wrap items-center gap-3">
          {/* Во время повтора текст скрыт, но держит место: кнопка не прыгает. */}
          {loaded.failed ? <p role="alert" className={`t-body-compact text-danger${loading ? " invisible" : ""}`}>Список не прочитался.</p> : null}
          <Button variant="outline" className={BUSY} aria-disabled={loading || undefined} onClick={press}>
            {loading ? "Загружаем…" : loaded.failed ? "Повторить" : "Показать ещё"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
