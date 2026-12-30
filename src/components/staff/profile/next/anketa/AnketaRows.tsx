import { StatusChip } from "../../../blocks/StatusChip";
import type { AnketaEntry, AnketaRow } from "@/lib/v3/case-anketa-view";

/** Что с полем не так, словами. «Не проверено» - только когда в разделе есть и проверенные значения (`mixed`). */
function Notes({ row, mixed }: Readonly<{ row: AnketaRow; mixed: boolean }>) {
  return (
    <>
      {row.conflict ? <StatusChip label="Источники расходятся" tone="danger" /> : null}
      {row.proposal ? <StatusChip label="Есть предложение" tone="info" /> : null}
      {mixed && row.unconfirmed ? <span className="t-caption text-fg-3">не проверено</span> : null}
    </>
  );
}

function Portal({ label, value }: Readonly<{ label?: string; value: string }>) {
  return <p className="t-caption text-fg-2">{label ? `${label} в портале: ` : "В портале: "}<span className="text-fg">{value}</span></p>;
}

/** Плотные строки «подпись - значение». */
export function AnketaRows({ rows, mixed }: Readonly<{ rows: readonly AnketaRow[]; mixed: boolean }>) {
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-1">
      {rows.map((row) => (
        <div key={row.key} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 py-0.5" data-testid="v3-anketa-row">
          <dt className="t-body-compact text-fg-3">{row.label}</dt>
          <dd className="t-body-compact min-w-0 break-words text-fg">
            <span className="flex flex-wrap items-center gap-x-2">
              {row.value === null
                ? <span className={row.required ? "text-danger" : "text-fg-3"}>{row.required ? "Обязательное поле пустое" : "Пусто"}</span>
                : <span className="whitespace-pre-wrap">{row.value}</span>}
              <Notes row={row} mixed={mixed} />
            </span>
            {row.portal ? <Portal value={row.portal} /> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Учебное заведение, отец или мать: название крупнее, подробности строками под ним. */
export function AnketaEntryBlock({ entry, mixed }: Readonly<{ entry: AnketaEntry; mixed: boolean }>) {
  const flagged = entry.rows.filter((row) => row.conflict || row.proposal);
  const portal = entry.rows.filter((row) => row.portal);
  const unconfirmed = mixed && entry.rows.some((row) => row.unconfirmed);
  return (
    <div className="min-w-0 break-words py-0.5" data-testid="v3-anketa-entry">
      {entry.title ? <p className="t-item text-fg">{entry.title}</p> : null}
      {entry.lines.map((line) => <p key={line} className="t-body-compact text-fg-2">{line}</p>)}
      {unconfirmed ? <p className="t-caption text-fg-3">есть непроверенные значения</p> : null}
      {flagged.map((row) => <p key={row.key} className="flex flex-wrap items-center gap-x-2 t-caption text-fg-2">{row.label}: <Notes row={row} mixed={false} /></p>)}
      {portal.map((row) => <Portal key={row.key} label={row.label} value={row.portal!} />)}
    </div>
  );
}
