"use client";

import { XIcon } from "lucide-react";

import { useBroadcast } from "./broadcast-context";
import { pickedByStage, skippedCount } from "./broadcast-model";
import { peopleCount } from "./broadcast-words";

const SHOWN_NAMES = 4;

/** «Кому»: сколько, из каких колонок и первые имена — любого можно убрать. */
export function BroadcastRecipients() {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  const { selection, remove } = broadcast.picks;
  const people = [...selection.picked.values()];
  const columns = pickedByStage(selection, broadcast.stages);
  const skipped = skippedCount(selection);
  const rest = people.length - SHOWN_NAMES;
  return (
    <section aria-label="Кому" className="grid gap-1">
      <h3 className="t-item tabular-nums text-fg">Кому: {peopleCount(people.length)}</h3>
      {columns.length ? <p className="t-body-compact tabular-nums text-fg-2">{columns.map((column) => `${column.title}: ${column.count}`).join(" · ")}</p> : null}
      {skipped ? <p className="t-meta text-fg-3">Ещё {skipped} из этих колонок не писали нам, им не уйдёт.</p> : null}
      {people.length ? (
        <ul className="flex flex-wrap items-center gap-1.5 pt-1">
          {people.slice(0, SHOWN_NAMES).map((person) => (
            <li key={person.id} className="min-w-0">
              <button type="button" onClick={() => remove(person.id)} aria-label={`Убрать: ${person.name}`}
                className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-border bg-surface px-3 t-body-compact text-fg hover:border-control-edge hover:bg-surface-2">
                <span className="min-w-0 truncate">{person.name}</span>
                <XIcon size={14} aria-hidden="true" className="shrink-0 text-fg-3" />
              </button>
            </li>
          ))}
          {rest > 0 ? <li className="px-1 t-meta text-fg-3">и ещё {rest}</li> : null}
        </ul>
      ) : null}
    </section>
  );
}
