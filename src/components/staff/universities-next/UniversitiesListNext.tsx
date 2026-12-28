"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { LoaderCircleIcon } from "lucide-react";

import { EmptyState, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";

import { FilterMenu } from "../list-next/FilterMenu";
import { ListSearch } from "../list-next/ListSearch";
import { UniversityCard } from "./UniversityCard";
import { UniversityMoreMenu } from "./UniversityMoreMenu";
import type { UniversityListProps } from "./university-list-types";

/** Поиск, фильтры и порядок — одной белой строкой; справа — сколько нашлось и колесо, пока каталог обновляется. */
function FilterBar({ query, searchHidden, menus, order, found, pending, onOpen }: Pick<UniversityListProps, "query" | "searchHidden" | "menus" | "order" | "found"> & Readonly<{ pending: boolean; onOpen: (href: string) => void }>) {
  return (
    <div className="v3-soft-card flex flex-wrap items-center gap-2 p-3" data-testid="university-filters">
      <div className="flex min-w-48 flex-1 sm:max-w-75">
        <ListSearch action="/universities" value={query} placeholder="Найти университет" label="Поиск университетов" hidden={searchHidden} liveMs={300} />
      </div>
      {menus.map((menu) => <FilterMenu key={menu.key} menu={menu} onOpen={onOpen} />)}
      <div className="ms-auto flex items-center gap-1">
        {pending ? <LoaderCircleIcon aria-hidden="true" className="size-4 text-fg-3 motion-safe:animate-spin" /> : null}
        <p role="status" className="t-body-compact tabular-nums text-fg-2">{found}</p>
        {order ? <FilterMenu menu={order} kind="order" onOpen={onOpen} /> : null}
      </div>
    </div>
  );
}

/**
 * «Университеты» карточками с фото (28.12.2026): над ними поиск и фильтры «Страна», «Город», «Уровень», «Язык обучения», в шапке «…» с
 * редкими страницами. Отбирает и считает сервер; выбор живёт в адресе, поэтому ссылку можно отправить, а «Назад» возвращает к выбору.
 */
export function UniversitiesListNext({ cards, total, help, note, links, paging, empty, failure, ...bar }: UniversityListProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const open = (href: string) => startTransition(() => router.push(href, { scroll: false }));
  return (
    <PageShell title="Университеты" count={total} help={help} testId="v3-universities-next" actions={<UniversityMoreMenu links={links} />}>
      {failure ?? <>
        <FilterBar {...bar} pending={pending} onOpen={open} />
        {note ? <p className="t-body-compact text-fg-2">{note}</p> : null}
        {cards.length > 0 ? (
          <ul aria-label="Университеты" aria-busy={pending} className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
            {cards.map((card) => <UniversityCard key={card.id} card={card} />)}
          </ul>
        ) : (
          <div className="v3-soft-card">
            <EmptyState title={empty.title} description={empty.description} action={empty.action ? <Button variant="outline" asChild><Link href={empty.action.href}>{empty.action.label}</Link></Button> : undefined} />
          </div>
        )}
        {paging.previousHref || paging.nextHref ? (
          <nav aria-label="Страницы каталога" className="flex flex-wrap items-center justify-between gap-3">
            <p className="t-body-compact tabular-nums text-fg-2">{paging.range}</p>
            <div className="flex gap-2">
              {paging.previousHref ? <Button variant="outline" asChild><Link href={paging.previousHref}>Назад</Link></Button> : null}
              {paging.nextHref ? <Button variant="outline" asChild><Link href={paging.nextHref}>Дальше</Link></Button> : null}
            </div>
          </nav>
        ) : null}
      </>}
    </PageShell>
  );
}
