import { Skeleton } from "@/components/ui/skeleton";

/** Та же раскладка, что у готового экрана: при загрузке панели стоят на своих местах. */
export default function PartnersLoading() {
  return (
    <main className="flex w-full flex-col bg-surface md:min-h-0 md:flex-1" aria-busy="true">
      <header className="flex min-h-19 items-center border-b border-border px-4 py-2"><h1 className="t-page-title text-fg">Партнёры</h1></header>
      <p role="status" className="sr-only">Загружаем партнёров…</p>
      <div aria-hidden="true" className="grid min-h-0 flex-1 @3xl:grid-cols-[288px_minmax(0,1fr)] @5xl:grid-cols-[304px_minmax(0,1fr)_288px]">
        <div className="grid content-start gap-4 border-r border-border p-4">
          {[0, 1, 2, 3, 4, 5].map((row) => <Skeleton key={row} className="h-14" />)}
        </div>
        <div className="flex flex-col gap-4 bg-bg p-5">
          <Skeleton className="h-11 w-1/2" />
          <Skeleton className="h-24 w-2/3 self-end" />
          <Skeleton className="h-20 w-2/3" />
        </div>
        <div className="grid content-start gap-4 border-l border-border p-5 @max-5xl:hidden">
          {[0, 1, 2].map((row) => <Skeleton key={row} className="h-20" />)}
        </div>
      </div>
    </main>
  );
}
