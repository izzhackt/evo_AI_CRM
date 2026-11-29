import { SkeletonBlock } from "@/components/ui";

/**
 * Пока читается хаб: заготовки по форме старта хаба C (выбор владельца 29.11.2026) — тихие ссылки сверху (только на
 * компьютере: на телефоне они внизу), по центру заголовок, ряд плиток агентов и поле поручения. Заголовок страницы для
 * читалки — «ИИ-агенты» (как у вкладки браузера): что откроется — старт, «Все агенты» или «Работа за 7 дней», — заготовка не знает.
 */
export default function Loading() {
  return (
    <main
      data-testid="v3-ai-agents-loading"
      aria-busy="true"
      className="@container flex min-h-[calc(100svh-var(--shell-top,0px)-var(--shell-tabbar,0px)-var(--shell-safe-bottom,0px))] w-full flex-col px-4 pt-3.5 pb-2 @2xl:px-8 @2xl:pt-6 @2xl:pb-6"
    >
      <h1 className="t-page-title sr-only">ИИ-агенты</h1>
      <div className="hidden @2xl:flex @2xl:min-h-11 @2xl:items-center @2xl:justify-end">
        <SkeletonBlock className="h-4 w-72" />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center pt-6 pb-2 @2xl:pb-[8.5rem]">
        <div className="flex w-full max-w-[49rem] flex-col items-center">
          <SkeletonBlock className="h-8 w-72 max-w-full @2xl:h-10 @2xl:w-[26rem]" />
          <div className="mt-6 flex gap-8 @2xl:mt-8 @2xl:gap-24">
            {[0, 1, 2].map((index) => <SkeletonBlock key={index} className="size-12 rounded-2xl @2xl:size-[3.25rem]" />)}
          </div>
          <SkeletonBlock className="mt-10 h-[7.5rem] w-full rounded-[22px] @2xl:mt-12 @2xl:rounded-3xl" />
        </div>
      </div>
    </main>
  );
}
