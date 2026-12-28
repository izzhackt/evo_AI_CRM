import { SkeletonBlock } from "@/components/ui";
import { PageShell } from "@/components/kit";

/** Загрузка каталога — строка фильтров и карточки той же высоты, что придут на их место. */
export default function UniversitiesLoading() {
  return (
    <PageShell title="Университеты">
      <p role="status" className="sr-only">Загружаем каталог…</p>
      <SkeletonBlock className="h-17 rounded-2xl" />
      <div aria-busy="true" className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
        {Array.from({ length: 8 }, (_, index) => <SkeletonBlock key={index} className="h-72 rounded-2xl" />)}
      </div>
    </PageShell>
  );
}
