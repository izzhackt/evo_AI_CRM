import Link from "next/link";

import type { AiAgentsListResult } from "@/lib/ai-agents/contract";
import { cn } from "@/lib/utils";

import type { NextAgentsHasDefault } from "./agent-defaults";
import type { HubRunning } from "./hub-model";
import { HUB_ALL_HREF, hubStart } from "./hub-start";
import { NextHubAsk } from "./NextHubAsk";
import { NextHubGemini, NextHubHeader, NextHubWeekLink, QUIET_LINK, QuietArrow } from "./NextHubHeader";
import { NextHubKeyMissing } from "./NextHubParts";
import { NextHubPending } from "./NextHubPending";
import { NextHubTiles } from "./NextHubTiles";

/**
 * Старт «ИИ-агентов» — хаб C «Старт как ChatGPT» (выбор владельца 29.11.2026): тихая верхняя строка, по центру «Что поручить
 * агентам?», плитки агентов роли (со знаком в углу, только когда он важен), поле поручения выбранному агенту с его примерами,
 * «N ждут решения · Разобрать», «Все агенты и их работа» — подробный список на `?view=all` — и «Работа за 7 дней» — числа недели
 * на `?view=week` (решение Айвара 29.11.2026). Список уже отфильтрован сервером по роли (`readAiAgents`). Без ключа Claude
 * поле не рисуется — одна строка о ключе, плитки остаются на виду со своим состоянием (списком, без выбора); так же, когда
 * ни один агент роли сейчас не берёт поручение. Просмотр роли видит то же поле, но отправить не может.
 */
export function NextHub({ list, running, faces, runtimeConfigured, preview, previewRole, hasDefault }: Readonly<{
  list: AiAgentsListResult;
  running: HubRunning;
  faces: readonly string[];
  runtimeConfigured: boolean;
  preview: boolean;
  previewRole: string | null;
  hasDefault: NextAgentsHasDefault;
}>) {
  const start = hubStart({ list, running, runtimeConfigured, preview, hasDefault });
  const live = start.picks.some((pick) => pick.ready);
  return (
    <main
      data-testid="v3-ai-agents"
      data-aia-view="start"
      className="@container flex min-h-[calc(100svh-var(--shell-top,0px)-var(--shell-tabbar,0px)-var(--shell-safe-bottom,0px))] w-full flex-col px-4 pt-3.5 pb-2 @2xl:px-8 @2xl:pt-6 @2xl:pb-6"
    >
      <NextHubHeader preview={preview} previewRole={previewRole} />
      <div className="flex flex-1 flex-col items-center justify-center pt-6 pb-2 @2xl:pb-[8.5rem]" data-testid="v3-aia-hub">
        <div className="flex w-full max-w-[49rem] flex-col items-center">
          <h1 className="v3-aia-title t-page-title text-center text-fg">Что поручить агентам?</h1>
          {live ? (
            <NextHubAsk picks={start.picks} rules={start.rules} disabled={preview} />
          ) : (
            <>
              {/* У роли только агенты без правил (куратор Европы) — плиток нет, пустого ряда тоже: они в «Всех агентах». */}
              {start.picks.length > 0 ? <NextHubTiles picks={start.picks} rules={start.rules} /> : null}
              {runtimeConfigured ? (
                <p className="mt-4 text-center t-body-compact text-fg-3" data-testid="v3-aia-nobody">Сейчас поручить некому: агенты выключены или не готовы.</p>
              ) : (
                <NextHubKeyMissing className="mt-4 justify-center text-center" />
              )}
            </>
          )}
          {start.waiting ? (
            <NextHubPending total={start.waiting.total} href={start.waiting.href} faces={faces} className="mt-[1.125rem] @2xl:mt-8" />
          ) : null}
          <div className={cn("flex flex-wrap justify-center gap-x-3 @2xl:gap-x-4", start.waiting ? null : "mt-4 @2xl:mt-6")}>
            {/* На телефоне здесь все тихие ссылки (верхней строки у него нет): кегль подписи, на компьютере — подписи поля. */}
            <Link href={HUB_ALL_HREF} data-testid="v3-aia-all" className={cn(QUIET_LINK, "text-xs font-medium text-fg-2 @2xl:px-1.5 @2xl:text-sm")}>Все агенты и&nbsp;их&nbsp;работа<QuietArrow /></Link>
            <NextHubWeekLink testId="v3-aia-week-link-phone" className="text-xs font-medium text-fg-2 @2xl:hidden" />
            <NextHubGemini testId="v3-aia-gemini-phone" className="text-xs font-medium text-fg-2 @2xl:hidden" />
          </div>
        </div>
      </div>
    </main>
  );
}
