import { SkeletonBlock } from "@/components/ui";
import { PageShell } from "@/components/kit";

/** Каркас доски: одна строка с названием, поиском и фильтрами и колонки этапов той же ширины, что у доски; лишние обрезаны краем. */
export default function PipelineLoading() {
  return (
    <PageShell title="Воронка продаж" width="full" toolbar={(
      <div className="flex gap-2 @2xl:gap-3">
        <SkeletonBlock className="h-11 min-w-0 flex-1 @2xl:max-w-[24rem]" />
        <SkeletonBlock className="h-11 w-12 @2xl:w-28" />
      </div>
    )}>
      <div aria-busy="true" className="flex flex-col gap-3">
        <p role="status" className="sr-only">Загружаем воронку…</p>
        <div className="grid min-h-[320px] flex-1 gap-3 overflow-hidden @[43.75rem]:grid-cols-[repeat(6,minmax(15rem,1fr))]">
          {Array.from({ length: 6 }, (_, index) => (
            <SkeletonBlock key={index} className={index === 0 ? "h-full min-h-40" : "hidden h-full @[43.75rem]:block"} />
          ))}
        </div>
      </div>
    </PageShell>
  );
}
