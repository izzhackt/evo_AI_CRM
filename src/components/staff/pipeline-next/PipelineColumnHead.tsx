import { leadsWord } from "@/components/staff/marketing-next/marketing-next-format";

/**
 * Шапка колонки «Всех этапов», как в воронке amoCRM (25.12.2026): название по центру, под ним число лидов и линия во всю колонку.
 * Линия нейтральная: цвета у нас свои, а подкрашивать колонки нельзя. Шапка стоит на месте, пока карточки листают вниз.
 */
export function PipelineColumnHead({ title, count }: Readonly<{ title: string; count: number }>) {
  return (
    <header className="grid content-end gap-0.5 border-b-2 border-control-edge bg-bg pb-2 text-center @[43.75rem]:sticky @[43.75rem]:top-0 @[43.75rem]:z-10">
      <h2 className="t-item line-clamp-2 break-words text-fg">{title}</h2>
      <p className="t-meta tabular-nums text-fg-3" data-testid="v3-pipeline-column-count">{leadsWord(count)}</p>
    </header>
  );
}
