import { leadsWord } from "@/components/staff/marketing-next/marketing-next-format";
import { BroadcastColumnNote, BroadcastColumnPick } from "@/components/staff/pipeline-next/broadcast/BroadcastColumnParts";
import { partnersWord } from "@/components/staff/pipeline-next/PipelinePartners";
import type { PipelineLead } from "@/components/staff/pipeline-next/types";

/**
 * Шапка колонки «Всех этапов», как в воронке amoCRM (25.12.2026): название по центру, под ним число лидов и линия во всю колонку.
 * Линия — цвета своего этапа (владелец 28.12.2026: «цветы добавить»), того же, что строка «Этапа» в «Фильтрах» (`--sales-tone` по
 * `data-stage` колонки, staff.css); сама колонка не подкрашена. Шапка стоит на месте, пока карточки листают вниз. При выборе для рассылки
 * рядом с названием — галочка всей колонки, вместо числа лидов — «можно N из M» (`leads={null}`: в колонке не выбирают). `count={null}` —
 * сколько всего, неизвестно: вместо числа `note`. `partners` — рядом с лидами ещё партнёры («Сотрудничество»).
 */
export function PipelineColumnHead({ title, count, note, leads, partners = null }: Readonly<{ title: string; count: number | null; note?: string; leads: readonly PipelineLead[] | null; partners?: number | null }>) {
  const heading = <h2 className="t-item line-clamp-2 break-words text-fg">{title}</h2>;
  return (
    <header className="v3-sales-head grid content-end gap-0.5 bg-bg pb-2 text-center @[43.75rem]:sticky @[43.75rem]:top-0 @[43.75rem]:z-20">
      {leads ? <BroadcastColumnPick title={title} leads={leads}>{heading}</BroadcastColumnPick> : heading}
      <BroadcastColumnNote leads={leads}>
        <p className="t-meta tabular-nums text-fg-3" data-testid="v3-pipeline-column-count">{count === null ? note : partners === null ? leadsWord(count) : `${leadsWord(count)}, ${partnersWord(partners)}`}</p>
      </BroadcastColumnNote>
    </header>
  );
}
