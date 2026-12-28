import { SkeletonBlock } from "@/components/ui";

const TITLE_WIDTHS = ["w-7/12", "w-5/12", "w-1/2", "w-2/3"];
const TREE_WIDTHS = ["w-32", "w-24", "w-28", "w-20"];

/** Загрузка дерева: строки 44 px с местом под стрелку. */
export function KnowledgeTreeSkeleton({ rows = 5 }: Readonly<{ rows?: number }>) {
  return (
    <ul aria-hidden="true" className="space-y-0.5" data-testid="knowledge-tree-skeleton">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex min-h-11 items-center gap-2 ps-11">
          <SkeletonBlock className={`h-3.5 rounded-nav ${TREE_WIDTHS[index % TREE_WIDTHS.length]}`} />
        </li>
      ))}
    </ul>
  );
}

/** Загрузка папок: плитки того же места и той же высоты, что настоящие. */
export function KnowledgeTilesSkeleton({ tiles = 12 }: Readonly<{ tiles?: number }>) {
  return (
    <ul aria-hidden="true" className="grid grid-cols-2 gap-y-3 @lg/kb:grid-cols-3 @2xl/kb:grid-cols-4 @4xl/kb:grid-cols-6" data-testid="knowledge-tiles-skeleton">
      {Array.from({ length: tiles }, (_, index) => (
        <li key={index} className="grid justify-items-center gap-2 px-2 py-3">
          <SkeletonBlock className="h-[61px] w-[76px] rounded-ctl" />
          <SkeletonBlock className={`h-4 rounded-nav ${TREE_WIDTHS[index % TREE_WIDTHS.length]}`} />
          <SkeletonBlock className="h-3 w-16 rounded-nav" />
        </li>
      ))}
    </ul>
  );
}

/** Загрузка недавнего: шесть строк высотой настоящих. */
export function KnowledgeRecentSkeleton() {
  return (
    <ul aria-hidden="true" className="divide-y divide-border" data-testid="knowledge-recent-skeleton">
      {Array.from({ length: 6 }, (_, index) => (
        <li key={index} className="flex min-h-12 items-center gap-3 px-4">
          <SkeletonBlock className="h-6 w-11 rounded-nav" />
          <SkeletonBlock className={`h-3.5 rounded-nav ${TITLE_WIDTHS[index % TITLE_WIDTHS.length]}`} />
        </li>
      ))}
    </ul>
  );
}

/** Первая загрузка страницы (Suspense): форма главной — папки и недавнее под ними. */
export function KnowledgeLibrarySkeleton() {
  return (
    <div aria-busy="true" className="@container/kb grid gap-4" data-testid="knowledge-skeleton">
      <p role="status" className="sr-only">Загружаем базу знаний…</p>
      <div className="rounded-card border border-border bg-surface px-3 py-5"><KnowledgeTilesSkeleton /></div>
      <div className="rounded-card border border-border bg-surface"><KnowledgeRecentSkeleton /></div>
    </div>
  );
}
