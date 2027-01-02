"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { OnecHeld } from "@/lib/integrations/onec/model";
import { releaseOnecPairAction } from "@/lib/v3/onec-export-actions";

import { onecHeldReason, onecHeldRecords } from "./onec-status-text";
import { amount } from "./StudentDebtsNext";

/** Сколько строк на экране без «Показать все». */
const ON_SCREEN = 5;

const caseHref = (caseId: string) => `/profile?case=${encodeURIComponent(caseId)}&tab=money`;

const Held = ({ item }: Readonly<{ item: OnecHeld }>) => {
  const name = item.name ?? "Без имени";
  return (
    <div className="min-w-0">
      <p className="t-body-compact">
        {item.side === "case" && item.caseId ? <Link href={caseHref(item.caseId)} className="underline underline-offset-4">{name}</Link> : name}{" "}
        <span className="text-fg-2">({item.side === "case" ? "дело" : "отчёт"}) · {onecHeldRecords(item, amount)}</span>
      </p>
      <p className="t-meta tabular-nums text-fg-2">
        {onecHeldReason(item, amount)}
        {item.side === "report" && item.caseId ? <> · <Link href={caseHref(item.caseId)} className="underline underline-offset-4">дело</Link></> : null}
      </p>
    </div>
  );
};

/** Что не вошло в файл. Сомнение снимает человек («это разное») или правка самой записи; оплату без даты — только правка. */
export function OnecHeldList({ held, count }: Readonly<{ held: readonly OnecHeld[]; count: number }>) {
  const [all, setAll] = useState(false);
  const [ask, setAsk] = useState<OnecHeld | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (count === 0) return null;

  const close = () => { setAsk(null); setFailed(null); };
  const release = (item: OnecHeld) => {
    setFailed(null);
    start(async () => {
      const answer = await releaseOnecPairAction(item.a, item.b).catch(() => ({ status: "unavailable" as const }));
      if (answer.status === "ok") close();
      else setFailed(answer.status === "denied" ? "Нет права: отмечает админ или бухгалтер, не в режиме «Смотреть как»." : "Не получилось. Повторите.");
    });
  };

  return (
    <section aria-labelledby="onec-held-title" className="grid gap-3 border-t border-border pt-3" data-testid="onec-held">
      <h3 id="onec-held-title" className="flex items-center gap-1.5 t-label">Не вошли в файл — проверьте связь: {count}
        <HelpTip label="Пояснение: проверьте связь">Сомнение в файл не идёт: ждёт то, что может быть теми же деньгами или тем же человеком, а другая сторона идёт. Это одно и то же — ничего делать не нужно. Разное — нажмите «Это разное»: ответ только про эту строку списка. То, что ждало при выгрузке, само в файл не перейдёт: нужен ваш ответ или правка самой записи. Оплата из отчёта и из дела сходится сама, только когда сумма и даты совпадают и кандидат один.</HelpTip>
      </h3>
      <ul className="grid gap-3">
        {(all ? held : held.slice(0, ON_SCREEN)).map((item) => (
          <li key={`${item.a}:${item.b}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Held item={item} />
            {item.reason === "incomplete" ? null : <Button variant="outline" size="sm" disabled={pending} onClick={() => setAsk(item)}>Это разное</Button>}
          </li>
        ))}
      </ul>
      {held.length > ON_SCREEN ? (
        <Button variant="link" className="h-auto justify-self-start p-0" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Свернуть" : `Показать все ${held.length}`}
        </Button>
      ) : null}
      {all && count > held.length ? <p className="t-meta text-fg-2">Показаны {held.length} из {count}.</p> : null}
      <Dialog open={ask !== null} onOpenChange={(next) => { if (!next && !pending) close(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Это разное?</DialogTitle>
            <DialogDescription>
              {ask ? `«${ask.name ?? "Без имени"}»: ${onecHeldRecords(ask, amount)}. Запись пойдёт в следующий файл, если других сомнений нет. Отменить это решение нельзя.` : ""}
            </DialogDescription>
          </DialogHeader>
          {failed ? <p role="alert" className="t-body-compact text-danger">{failed}</p> : null}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={close}>Не сейчас</Button>
            <Button disabled={pending} onClick={() => ask && release(ask)}>{pending ? "Отмечаем…" : "Да, разное"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
