import { Skeleton } from "@/components/ui/skeleton";

/** Та же раскладка, что у готового экрана: при загрузке панели стоят на своих местах. */
export default function PartnersLoading() {
  return (
    <main className="flex w-full flex-col bg-surface md:min-h-0 md:flex-1" aria-busy="true">
      <p role="status" className="sr-only">Загружаем партнёров…</p>
      <div className="grid min-h-0 flex-1 @2xl:grid-cols-[320px_minmax(0,1fr)]">
        <div className="grid content-start gap-4 border-r border-border p-4">
          <h1 className="t-page-title flex min-h-11 items-center text-fg">Партнёры</h1>
          {[0, 1, 2, 3, 4, 5].map((row) => <Skeleton key={row} className="h-12" />)}
        </div>
        <div aria-hidden="true" className="flex flex-col gap-4 bg-bg p-5">
          <Skeleton className="h-11 w-1/2" />
          <Skeleton className="h-24 w-2/3 self-end" />
          <Skeleton className="h-20 w-2/3" />
        </div>
      </div>
    </main>
  );
}
