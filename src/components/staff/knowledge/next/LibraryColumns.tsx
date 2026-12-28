"use client";

import { createContext, use } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import type { DataTableColumn } from "@/components/kit";
import { StatusBadge } from "@/components/kit";
import { FolderPicture } from "@/components/staff/blocks/FolderPicture";
import { Checkbox } from "@/components/ui/checkbox";
import type { KnowledgeItem } from "@/lib/knowledge-library-contract";

import { knowledgeWhen } from "../knowledge-look";
import { folderLook } from "./folder-look";
import { ItemMenu } from "./ItemMenu";
import { fileTag, itemPathLabel, KIND_NAMES, type KnowledgeHref } from "./library-model";
import { MaterialSign } from "./MaterialSign";
import type { KnowledgeActions } from "./useKnowledgeActions";
import type { KnowledgeData } from "./useKnowledgeData";

/** Строка списка; `place` — путь к папке словами: только в поиске и состояниях, в самой папке он у всех один. */
export type LibraryRow = KnowledgeItem & Readonly<{ place: string }>;
type Shared = Readonly<{ data: KnowledgeData; actions: KnowledgeActions; folderById: ReadonlyMap<string, KnowledgeItem> }>;

/**
 * Живое — выбранное, папки, действия — ячейки берут отсюда, а сами колонки постоянны: новая колонка на каждое нажатие пересоздавала бы
 * все ячейки, и фокус с отметки или «⋯» терялся бы.
 */
const Library = createContext<Shared | null>(null);
export const LibraryProvider = Library.Provider;
function useLibrary(): Shared {
  const shared = use(Library);
  if (!shared) throw new Error("Колонки базы знаний стоят вне таблицы");
  return shared;
}

/** Адрес записи: папка открывает свой список, остальное — материал в папке (`item`). */
export function itemHref(item: KnowledgeItem, href: KnowledgeHref): string {
  return item.kind === "folder" ? href({ area: item.area, folder: item.id }) : href({ area: item.area, folder: item.parent_id, item: item.id });
}

/** Показан ли список вне одной папки: поиск, корзина, архив, неразобранное, на уточнении. */
export const isElsewhere = ({ text, view }: Pick<KnowledgeData, "text" | "view">) => Boolean(text) || view !== "list";

export function libraryRows(list: Pick<KnowledgeData, "rows" | "text" | "view" | "searchAll">, folderById: Shared["folderById"]): LibraryRow[] {
  const elsewhere = isElsewhere(list);
  return list.rows.map((item) => ({ ...item, place: elsewhere ? itemPathLabel(item, folderById, list.searchAll && item.area !== "internal") : "" }));
}

function SelectAll() {
  const { rows, selected, toggleAll } = useLibrary().data;
  return <Checkbox aria-label="Выбрать показанные материалы" checked={rows.length > 0 && rows.every((item) => selected.has(item.id))} onCheckedChange={(on) => toggleAll(on === true)} />;
}
function SelectRow({ item, className }: Readonly<{ item: LibraryRow; className?: string }>) {
  const { selected, toggle } = useLibrary().data;
  return <Checkbox className={className} aria-label={`Выбрать: ${item.title}`} checked={selected.has(item.id)} onCheckedChange={(on) => toggle(item.id, on === true)} />;
}
function Kind({ item }: Readonly<{ item: LibraryRow }>) {
  return <MaterialSign item={item} folderById={useLibrary().folderById} />;
}
/** Название — ссылка строки (`data-queue-open`). «На уточнении» — значком, кроме самого этого списка: там оно у каждой строки. */
function Title({ item }: Readonly<{ item: LibraryRow }>) {
  const { href, view } = useLibrary().data;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 md:-my-3">
      {/* Телефон: выбор стоит в заголовке карточки (колонка «Выбрать» там скрыта). */}
      <SelectRow item={item} className="md:hidden" />
      <IntentPrefetchLink href={itemHref(item, href)} data-queue-open="" className="flex min-h-12 min-w-0 items-center font-medium text-fg underline-offset-4 hover:underline [overflow-wrap:anywhere]">{item.title}</IntentPrefetchLink>
      {item.review_question && view !== "review" ? <StatusBadge label="На уточнении" tone="warn" /> : null}
    </span>
  );
}
/** Где лежит: папка ссылкой; убранная вместе с материалом — словами. */
function Place({ item }: Readonly<{ item: LibraryRow }>) {
  const { data, folderById } = useLibrary();
  const folder = folderById.get(item.parent_id ?? "");
  if (!folder) return <span className="t-body-compact text-fg-3">{item.parent_id ? data.view === "archive" ? "Папка в архиве" : "Папка в корзине" : item.place || (item.kind === "folder" ? null : "Без папки")}</span>;
  return (
    <IntentPrefetchLink href={data.href({ area: folder.area, folder: folder.id })} className="-my-3 flex min-h-11 min-w-0 items-center gap-2 text-fg-2 underline-offset-4 hover:text-fg hover:underline">
      <FolderPicture tone={folderLook(folder, folderById).tone} size="sm" /><span className="line-clamp-2 [overflow-wrap:anywhere]">{item.place}</span>
    </IntentPrefetchLink>
  );
}
function When({ item }: Readonly<{ item: LibraryRow }>) {
  const { loadedAt } = useLibrary().data;
  return <time dateTime={item.updated_at} className="whitespace-nowrap text-fg-2 tabular-nums">{loadedAt ? knowledgeWhen(item.updated_at, loadedAt) : null}</time>;
}
function RowMenu({ item }: Readonly<{ item: LibraryRow }>) {
  const { data, actions } = useLibrary();
  return <span className="-mx-3 -my-3 inline-flex align-middle"><ItemMenu items={[item]} label={`Действия: ${item.title}`} data={data} actions={actions} /></span>;
}

const columns = (elsewhere: boolean): DataTableColumn<LibraryRow>[] => [
  { id: "select", enableSorting: false, enableHiding: false, enableGlobalFilter: false, meta: { label: "Выбрать", mobile: "hide", fit: true }, header: () => <SelectAll />, cell: ({ row }) => <SelectRow item={row.original} /> },
  { id: "kind", header: "Тип", accessorFn: (item) => (item.kind === "file" ? fileTag(item.title) : KIND_NAMES[item.kind]), meta: { label: "Тип", mobile: "hide", fit: true }, cell: ({ row }) => <Kind item={row.original} /> },
  { id: "title", header: "Название", accessorFn: (item) => item.title, enableHiding: false, sortFn: "text", meta: { label: "Название", mobile: "title", opensRow: true }, cell: ({ row }) => <Title item={row.original} /> },
  ...(elsewhere ? [{ id: "place", header: "Папка", accessorFn: (item) => item.place, meta: { label: "Папка" }, cell: ({ row }) => <Place item={row.original} /> } satisfies DataTableColumn<LibraryRow>] : []),
  { id: "updated", header: "Изменено", accessorFn: (item) => item.updated_at, enableGlobalFilter: false, sortFn: "text", meta: { label: "Изменено", align: "end" }, cell: ({ row }) => <When item={row.original} /> },
  { id: "menu", header: () => <span className="sr-only">Действия</span>, enableSorting: false, enableHiding: false, enableGlobalFilter: false, meta: { label: "Действия", align: "end", fit: true }, cell: ({ row }) => <RowMenu item={row.original} /> },
];

/** Колонки: отметка, вид, название, папка (вне одной папки), когда меняли и «⋯». */
export const IN_FOLDER = columns(false);
export const ELSEWHERE = columns(true);
