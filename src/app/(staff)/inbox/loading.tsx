import { SkeletonBlock } from "@/components/ui";

/**
 * WhatsApp — пункт «Продаж»: пока идёт чтение, тот же каркас без отступов (`main.v3-inbox-frame`) и та же область
 * (список 320 px слева, стол справа), что у страницы, — без прыжка раскладки.
 */
export default function InboxLoading() {
  return (
    <main className="v3-inbox-frame flex w-full flex-col md:min-h-0 md:flex-1">
      <h1 className="t-page-title sr-only">WhatsApp</h1>
      <p role="status" className="sr-only">Загружаем диалоги…</p>
      <div
        aria-busy="true"
        aria-label="Диалоги"
        className="v3-inbox grid min-h-0 flex-1 overflow-hidden bg-surface @4xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]"
      >
        <div className="flex min-h-0 flex-col border-border @4xl:border-e">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="border-b border-border p-3">
              <SkeletonBlock className="h-10" />
            </div>
          ))}
        </div>
        <div className="hidden bg-bg @4xl:block" />
      </div>
    </main>
  );
}
