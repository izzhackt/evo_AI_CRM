"use client";

import { useState, useTransition } from "react";

import { HelpTip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OnecResult } from "@/lib/integrations/onec";
import type { OnecStatus } from "@/lib/integrations/onec/model";
import { downloadOnecAction, exportOnecAction, type OnecExportAnswer } from "@/lib/v3/onec-export-actions";

import { OnecHeldList } from "./OnecHeldList";
import { OnecPastFiles } from "./OnecPastFiles";
import { onecStatusText } from "./onec-status-text";

const FAILED = {
  empty: "Нового за эти даты нет.",
  denied: "Нет права: нужен «Полный просмотр финансов» на всю организацию, и не в режиме «Смотреть как».",
  invalid: "Проверьте даты: «С» не позже «По».",
  unavailable: "Не получилось выгрузить. Повторите.",
} as const;

function save({ filename, base64 }: Readonly<{ filename: string; base64: string }>) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** «Выгрузка в 1С»: статус «выгружено до», даты и одна кнопка; файл скачивается сразу. */
export function OnecExportCard({ read }: Readonly<{ read: OnecResult<OnecStatus> }>) {
  const status = read.status === "ok" ? read.value : null;
  // Первая выгрузка задаёт начало учёта насовсем: дату выбирает человек, а не «1-е число этого месяца».
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(status?.today ?? "");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [note, setNote] = useState<Readonly<{ text: string; alert: boolean }> | null>(null);
  const [pending, start] = useTransition();
  const firstRun = status?.firstFrom === null;

  // Другие даты — другой запрос: под прежним номером база отдала бы тот же файл или отказала бы.
  const pick = (set: (value: string) => void, value: string) => { set(value); setRequestId(crypto.randomUUID()); };

  function run(request: () => Promise<OnecExportAnswer>) {
    setNote(null);
    start(async () => {
      const answer = await request().catch(() => ({ status: "unavailable" as const }));
      if (answer.status !== "file") return setNote({ text: FAILED[answer.status], alert: answer.status !== "empty" });
      save(answer);
      setRequestId(crypto.randomUUID());
      setNote({ text: `Файл скачан, записей: ${answer.count}.`, alert: false });
    });
  }

  return (
    <section className="v3-soft-card grid min-w-0 gap-3 p-4" aria-labelledby="onec-title" data-testid="v3-onec-export">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 gap-1">
          <h2 id="onec-title" className="flex items-center gap-1.5 t-section">Выгрузка в 1С
            <HelpTip label="Пояснение: выгрузка в 1С">Файл Excel для бухгалтера: что добавить, изменить или отменить в 1С — оплаты, возвраты, договоры и контрагенты. Отправленное не переписывается: «изменить» и «отменить» — только если исправили или удалили саму запись. Что может быть теми же деньгами, ждёт в «Проверьте связь». Две продажи одного дела идут в файл обе, а «Получено за месяц» считает большую из них, поэтому суммы могут расходиться. Прямой связи с 1С пока нет.</HelpTip>
          </h2>
          <p className={status ? "t-body-compact text-fg-2" : "t-body-compact text-danger"}>
            {status ? onecStatusText(status) : "Не удалось проверить, что уже выгружено в 1С. Обновите страницу."}</p>
        </div>
        {status ? (
          <form className="flex flex-wrap items-end gap-3" aria-busy={pending}
            onSubmit={(event) => { event.preventDefault(); run(() => exportOnecAction(status.firstFrom ?? from, to, requestId)); }}>
            {firstRun ? <div className="grid gap-1"><Label htmlFor="onec-from">С</Label>
              <Input id="onec-from" type="date" required value={from} max={to} onChange={(event) => pick(setFrom, event.target.value)} className="w-40" /></div> : null}
            <div className="grid gap-1"><Label htmlFor="onec-to">По</Label>
              <Input id="onec-to" type="date" required value={to} min={status.firstFrom ?? from} onChange={(event) => pick(setTo, event.target.value)} className="w-40" /></div>
            <Button type="submit" disabled={pending}>{pending ? "Готовим…" : "Скачать для 1С"}</Button>
          </form>
        ) : null}
      </div>
      {note ? <p role={note.alert ? "alert" : "status"} className={`t-body-compact ${note.alert ? "text-danger" : "text-fg-2"}`}>{note.text}</p> : null}
      {status ? <OnecHeldList held={status.held} count={status.heldCount} /> : null}
      {status ? <OnecPastFiles files={status.batches} disabled={pending} onDownload={(batchId) => run(() => downloadOnecAction(batchId))} /> : null}
    </section>
  );
}
