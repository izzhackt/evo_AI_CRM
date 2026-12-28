import type { ReactNode } from "react";

import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";

/**
 * Карточка с фото сверху (28.12.2026): вуз в каталоге и страна на «Университеты по странам». Нажимается вся карточка, название —
 * ссылка. `hidden` — страны нет в списке студентов: карточку видят только сотрудники, это сказано на фото.
 */
export function PhotoCard({ href, name, photo, hidden, children, ...item }: Readonly<{
  href: string; name: string; photo: ReactNode; hidden: boolean; children: ReactNode;
  "data-university-row"?: string; "data-country"?: string;
}>) {
  return (
    <li {...item} className="v3-soft-card group relative flex min-w-0 flex-col overflow-hidden transition-shadow hover:shadow-evo-lg! motion-reduce:transition-none">
      <div className="relative shrink-0">
        {photo}
        {hidden ? <span className="absolute bottom-3 left-3 rounded-nav bg-surface px-2 py-1 t-caption text-fg-2">Не показывается студентам</span> : null}
      </div>
      <div className="flex flex-1 flex-col px-4 pt-3.5 pb-4">
        <h2 className="t-section leading-5! text-fg">
          <IntentPrefetchLink href={href} title={name} data-queue-open=""
            className="line-clamp-2 break-words before:absolute before:inset-0 before:z-1 before:rounded-2xl before:content-[''] group-hover:underline group-hover:underline-offset-4 focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-fg">
            {name}
          </IntentPrefetchLink>
        </h2>
        {children}
      </div>
    </li>
  );
}
