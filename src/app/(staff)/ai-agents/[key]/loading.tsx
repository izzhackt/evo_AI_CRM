import { SkeletonBlock } from "@/components/ui";
import { PageShell } from "@/components/kit";
import { NextChatLoading } from "@/components/staff/ai-agents-next/NextChatLoading";

/**
 * Пока читается агент: «Чат» — заготовка полноэкранного чата (меню CRM не появляется на миг при смене агента); остальные
 * вкладки — заготовки по форме страницы любой вкладки: строка вкладок и один блок, число плиток и графиков заранее неизвестно.
 */
export default function Loading() {
  return (
    <NextChatLoading
      page={(
        <PageShell title="ИИ-агенты" testId="v3-ai-agent-loading">
          <div className="space-y-4" aria-busy="true">
            <SkeletonBlock className="h-11 w-full max-w-xl" />
            <SkeletonBlock className="h-56" />
          </div>
        </PageShell>
      )}
    />
  );
}
