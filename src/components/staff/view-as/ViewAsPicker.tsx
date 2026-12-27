"use client";

import { useState, type ReactNode } from "react";

import { DetailSheet } from "@/components/kit/DetailSheet";
import { shortPersonName } from "@/components/staff/queue/person-name";
import { Input } from "@/components/ui/input";

export type ViewAsGroup = Readonly<{ title: string; people: readonly Readonly<{ id: string; name: string }>[] }>;

/** «Смотреть как» (владелец 28.12): что получает оболочка. Без значения ни кнопки, ни полосы нет. */
export type ViewAsProps = Readonly<{
  groups: readonly ViewAsGroup[];
  /** Чьими глазами смотрят сейчас; null — обычный вход. */
  viewing: string | null;
  pickAction: (formData: FormData) => void | Promise<void>;
  exitAction: () => void | Promise<void>;
}>;

const ROW = "v3-choice flex min-h-11 w-full min-w-0 items-center rounded-nav px-3 py-2 text-start t-body-compact text-fg transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring";

/** Панель с сотрудниками по отделам и поиском; выбор — обычная форма с `membershipId`. */
export function ViewAsPicker({ groups, pickAction, trigger }: Readonly<Pick<ViewAsProps, "groups" | "pickAction"> & { trigger: ReactNode }>) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase("ru");
  const shown = groups
    .map((group) => ({ ...group, people: group.people.filter((person) => person.name.toLocaleLowerCase("ru").includes(needle)) }))
    .filter((group) => group.people.length > 0);

  return (
    <DetailSheet title="Смотреть как" description="Только просмотр, изменить ничего нельзя." trigger={trigger}>
      <Input type="search" aria-label="Поиск сотрудника" placeholder="Имя сотрудника" value={query} onChange={(event) => setQuery(event.target.value)} />
      <form action={pickAction}>
        {shown.map((group) => (
          <section key={group.title} aria-label={group.title} className="mt-4">
            <h3 className="t-caption px-3 pb-1 text-fg-3">{group.title}</h3>
            <ul>
              {group.people.map((person) => (
                <li key={person.id}>
                  <button type="submit" name="membershipId" value={person.id} title={person.name} className={ROW}>
                    <span className="truncate">{shortPersonName(person.name)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </form>
      {shown.length === 0 ? <p className="t-body-compact mt-4 px-3 text-fg-2">Никого не нашли</p> : null}
    </DetailSheet>
  );
}
