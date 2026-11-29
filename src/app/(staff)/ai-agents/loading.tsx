import { SkeletonBlock } from "@/components/ui";

/**
 * Пока читается хаб: заготовки по форме хаба v2 (холст владельца 27.11.2026) в той же колонке 720 px — шапка, карточка
 * «Что поручить?» и панель строк агентов.
 */
export default function Loading() {
  return (
    <main data-testid="v3-ai-agents-loading" className="mx-auto w-full max-w-[48rem] px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between gap-6">
        <div className="flex min-w-0 items-center">
          <h1 className="t-page-title text-fg">ИИ-агенты</h1>
        </div>
      </div>
      <div className="mt-4 grid gap-6" aria-busy="true">
        <SkeletonBlock className="h-36 rounded-[20px]" />
        <div className="grid gap-3">
          <SkeletonBlock className="h-6 w-24" />
          <SkeletonBlock className="h-72 rounded-[20px]" />
        </div>
      </div>
    </main>
  );
}
