import type { ReactNode } from "react";

/**
 * Правая колонка карточки лида: переписка или заметки и события (решение владельца 27.12.2026). Без карточки и видимого
 * названия; в две колонки занимает всю высоту до низа окна. На `#lead-feed-title` уходит фокус после «Повторить» у
 * звонков (`LeadCallsRetry`).
 */
export function LeadColumnFrame({ title, extras, children }: Readonly<{ title: string; extras: ReactNode; children: ReactNode }>) {
  return (
    <section aria-labelledby="lead-feed-title" className="flex min-w-0 flex-col @4xl:min-h-0 @4xl:flex-1" data-testid="v3-lead-feed">
      <h2 id="lead-feed-title" tabIndex={-1} className="sr-only">{title}</h2>
      {/* Заявки с сайта стоят над колонкой; раскрытый список прокручивается внутри, чтобы не выдавливать поле вниз. */}
      {/* Отступы 16 px — как у ленты и поля ответа: заголовок заявок и его линии стоят в тот же край. */}
      {extras ? <div className="shrink-0 px-4 pb-2 empty:hidden">{extras}</div> : null}
      {children}
    </section>
  );
}
