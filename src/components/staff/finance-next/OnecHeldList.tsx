"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { OnecHeld } from "@/lib/integrations/onec/model";
import { releaseOnecPairAction } from "@/lib/v3/onec-export-actions";

import { onecHeldText } from "./onec-status-text";
import { amount } from "./StudentDebtsNext";

/** Сколько пар на экране без «Показать все». */
const ON_SCREEN = 5;

const Pair = ({ item }: Readonly<{ item: OnecHeld }>) => (
  <div className="min-w-0">
    <p className="t-body-compact">
      {item.saleName ?? "Без имени"} <span className="text-fg-2">(продажа)</span> ·{" "}
      <Link href={`/profile?case=${encodeURIComponent(item.caseId)}&tab=money`} className="underline underline-offset-4">{item.caseName ?? "Без имени"}</Link>{" "}
      <span className="text-fg-2">(дело)</span>
    </p>
    <p className="t-meta tabular-nums text-fg-2">{onecHeldText(item, amount)}</p>
  </div>
);

/** Что не вошло в файл, пока не ясно, одни ли это деньги. Решает человек: «Разные люди» — и в следующем файле идут обе стороны. */
export function OnecHeldList({ held, count }: Readonly<{ held: readonly OnecHeld[]; count: number }>) {
  const [all, setAll] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (count === 0) return null;

  const release = (item: OnecHeld) => {
    setFailed(null);
    start(async () => {
      const answer = await releaseOnecPairAction(item.saleId, item.caseId).catch(() => ({ status: "unavailable" as const }));
      if (answer.status !== "ok") setFailed(answer.status === "denied" ? "Нет права: отмечает админ или бухгалтер, не в режиме «Смотреть как»." : "Не получилось. Повторите.");
    });
  };

  return (
    <section aria-labelledby="onec-held-title" className="grid gap-3 border-t border-border pt-3" data-testid="onec-held">
      <h3 id="onec-held-title" className="flex items-center gap-1.5 t-label">Не вошли в файл — проверьте связь: {count}
        <HelpTip label="Пояснение: проверьте связь">Похоже, это одни и те же деньги в «Отчёте продаж» и в деле, поэтому в файл идёт одна сторона. Один человек — впишите в «Отчёт продаж» имя, как в деле. Разные — нажмите «Разные люди», и в следующем файле будут обе. «Повтор строки»: если вторая оплата настоящая, запишите платёж в деле.</HelpTip>
      </h3>
      <ul className="grid gap-3">
        {(all ? held : held.slice(0, ON_SCREEN)).map((item) => (
          <li key={`${item.saleId}:${item.caseId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Pair item={item} />
            {item.reason === "repeat" ? null : (
              <Button variant="outline" size="sm" disabled={pending} onClick={() => release(item)}>Разные люди</Button>
            )}
          </li>
        ))}
      </ul>
      {held.length > ON_SCREEN ? (
        <Button variant="link" className="h-auto justify-self-start p-0" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Свернуть" : `Показать все ${held.length}`}
        </Button>
      ) : null}
      {all && count > held.length ? <p className="t-meta text-fg-2">Показаны {held.length} из {count}.</p> : null}
      {failed ? <p role="alert" className="t-body-compact text-danger">{failed}</p> : null}
    </section>
  );
}
