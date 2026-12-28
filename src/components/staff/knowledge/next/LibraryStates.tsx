import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";

import { VIEW_NAMES } from "./library-model";
import type { KnowledgeData } from "./useKnowledgeData";

const VIEWS = ["inbox", "review", "archive", "trash"] as const;

/** Списки по состоянию в открытом разделе: сколько материалов без папки и на уточнении видно сразу, архив и корзина — за ссылкой. */
export function LibraryStates({ data }: Readonly<{ data: KnowledgeData }>) {
  const counts = data.home?.areas[data.area];
  const count = (view: (typeof VIEWS)[number]) => (view === "inbox" || view === "review" ? counts?.[view] ?? 0 : 0);
  return (
    <nav aria-label="Состояние материалов" className="min-w-0">
      <ul className="flex flex-wrap items-center gap-1">
        {VIEWS.map((view) => (
          <li key={view}>
            <IntentPrefetchLink href={data.href({ folder: null, view })} aria-current={data.view === view ? "page" : undefined} className="v3-choice inline-flex min-h-11 items-center gap-1.5 rounded-nav px-3 t-label text-fg-2 hover:bg-surface-2 hover:text-fg">
              {VIEW_NAMES[view]}
              {count(view) ? <span className="tabular-nums text-fg-3">{count(view)}</span> : null}
            </IntentPrefetchLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
