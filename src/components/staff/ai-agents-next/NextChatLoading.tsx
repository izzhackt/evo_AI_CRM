"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { isAiAgentChatRoute } from "@/lib/v3/board-layout";

/**
 * Загрузка страницы агента. Адрес «Чата» (`?tab=command` или без `?tab=`) — заготовка полноэкранного чата с меткой
 * `data-aia-full`: меню CRM спрятано и пока страница читается, поэтому смена агента в чате (и переход с хаба в чат) не
 * показывает на миг меню и страницу «ИИ-агенты». Остальные вкладки — прежняя заготовка страницы (`page`).
 */
export function NextChatLoading({ page }: Readonly<{ page: ReactNode }>) {
  const pathname = usePathname();
  const tab = useSearchParams().get("tab");
  if (!isAiAgentChatRoute(pathname, tab)) return page;
  return (
    <main data-testid="v3-ai-agent-loading" data-aia-full="" aria-busy="true" className="flex h-dvh min-h-0 w-full min-w-0 bg-bg">
      <h1 className="t-page-title sr-only">ИИ-агенты</h1>
      <div className="hidden w-[260px] shrink-0 flex-col gap-3 px-3 pt-4 md:flex">
        <Skeleton className="h-11 w-36" />
        <Skeleton className="h-14" />
        <Skeleton className="h-11" />
      </div>
      <div className="v3-evi-bg flex min-h-0 min-w-0 flex-1 md:my-2 md:me-2 md:rounded-xl md:border md:border-border" />
    </main>
  );
}
