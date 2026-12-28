import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";

import type { Crumb } from "./library-model";

/** Путь к открытому месту в одну строку: сверху вниз ссылками, последнее звено — заголовок того, что ниже. Справа — что относится к этому месту. */
export function LibraryCrumbs({ crumbs, sign, note, children }: Readonly<{
  crumbs: readonly Crumb[];
  sign?: React.ReactNode;
  note?: string | null;
  children?: React.ReactNode;
}>) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {sign}
      <nav aria-label="Путь" className="min-w-0">
        <ol className="flex flex-wrap items-center gap-x-1.5 t-body-compact text-fg-2" data-testid="knowledge-path">
          {crumbs.map((crumb, index) => (
            <li key={crumb.key} className="flex min-w-0 items-center gap-1.5">
              {index > 0 ? <span aria-hidden="true" className="text-fg-3">/</span> : null}
              {crumb.href
                ? <IntentPrefetchLink href={crumb.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-fg hover:underline [overflow-wrap:anywhere]">{crumb.label}</IntentPrefetchLink>
                : <h2 aria-current="page" className="min-w-0 t-section text-fg [overflow-wrap:anywhere]">{crumb.label}</h2>}
            </li>
          ))}
        </ol>
      </nav>
      {note ? <span className="t-meta text-fg-2 tabular-nums">{note}</span> : null}
      {children ? <div className="ms-auto flex min-w-0 flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}
