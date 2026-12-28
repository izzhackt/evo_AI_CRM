import { AgentsPower } from "@/components/staff/ai-agents/AgentsPower";
import type { AiAgentsListResult } from "@/lib/ai-agents/contract";
import type { AiAgentsPower } from "@/lib/ai-agents/power";

import type { NextAgentsHasDefault } from "./agent-defaults";
import type { HubRunning, HubUnsynced } from "./hub-model";
import { hubStart } from "./hub-start";
import { NextHubAsk } from "./NextHubAsk";
import { NextHubAllLink, NextHubHeader } from "./NextHubHeader";
import { NextHubKeyMissing } from "./NextHubParts";
import { NextHubWaitChip } from "./NextHubPending";
import { NextHubTiles } from "./NextHubTiles";
import { NextHubUnset } from "./NextHubUnset";

/**
 * Старт «ИИ-агентов» — хаб C «Старт как ChatGPT» в облике холста P3 «Премиум», вариант V2 «Над заголовком» (выбор владельца
 * 29.11.2026, «минималистично и удобно»): фон — тот же узор Эви, что у чата агента (`.v3-evi-bg`); тихая верхняя строка
 * ссылок; по центру чип «[N] ждут решения · Агент →», крупный «Что поручить агентам?», плитки агентов роли (знак в углу — только
 * когда он важен; не берущий поручение — пунктиром), поле поручения выбранному агенту с упоминанием «@ Агент ×» и его примерами
 * строками. На телефоне — «без перегруза»: верхней строки нет, под примерами одна ссылка «Все агенты →». Список уже отфильтрован
 * сервером по роли (`readAiAgents`). Без ключа Claude поле не рисуется — одна строка о ключе, плитки остаются на виду со своим
 * состоянием (списком, без выбора); так же, когда ни один агент роли сейчас не берёт поручение. У роли, чьи агенты без правил,
 * вместо вопроса — «ИИ-агенты» и что делать (`NextHubUnset`). Просмотр роли видит то же поле, но отправить не может.
 */
export function NextHub({ list, running, runtimeConfigured, preview, previewRole, hasDefault, unsynced = {}, assistant = false, power = null }: Readonly<{
  list: AiAgentsListResult;
  running: HubRunning;
  runtimeConfigured: boolean;
  preview: boolean;
  previewRole: string | null;
  hasDefault: NextAgentsHasDefault;
  /** Не синхронизированные с Claude агенты роли (значок у имени, «!» на плитке). */
  unsynced?: HubUnsynced;
  /** Плитка «Помощник в чате ОП» в ряду агентов: только отдел продаж и администратор. */
  assistant?: boolean;
  /** Общий выключатель всех агентов: кнопка администратору, строка — когда выключено. */
  power?: AiAgentsPower | null;
}>) {
  const start = hubStart({ list, running, runtimeConfigured, preview, hasDefault, unsynced });
  const live = start.picks.some((pick) => pick.ready);
  return (
    <main
      data-testid="v3-ai-agents"
      data-aia-view="start"
      className="v3-evi-bg @container flex min-h-[calc(100svh-var(--shell-top,0px)-var(--shell-tabbar,0px)-var(--shell-safe-bottom,0px))] w-full flex-col px-4 pt-4 pb-2 @2xl:px-10 @2xl:pt-2 @2xl:pb-6"
    >
      <NextHubHeader preview={preview} previewRole={previewRole} />
      <AgentsPower power={power} preview={preview} className="mt-2" />
      <div className="v3-aia-stage flex flex-1 flex-col items-center justify-center pt-4 pb-6 @2xl:pt-6 @2xl:pb-24" data-testid="v3-aia-hub">
        <div className="flex w-full max-w-[50rem] flex-col items-center">
          {start.waiting ? <NextHubWaitChip waiting={start.waiting} /> : null}
          {start.picks.length === 0 ? (
            // У роли только агенты без правил (куратор Европы): поручать некому — вместо вопроса слова и ход администратора.
            <NextHubUnset rulesHref={start.rules?.href ?? null} />
          ) : (
            <>
              <h1 className="v3-aia-title t-page-title text-center text-fg">Что поручить агентам?</h1>
              {live ? (
                <NextHubAsk picks={start.picks} rules={start.rules} assistant={assistant} disabled={preview} />
              ) : (
                <>
                  <NextHubTiles picks={start.picks} rules={start.rules} assistant={assistant} />
                  {runtimeConfigured ? (
                    <p className="mt-4 text-center t-body-compact text-fg-2" data-testid="v3-aia-nobody">Сейчас поручить некому: агенты выключены или не готовы.</p>
                  ) : (
                    <NextHubKeyMissing className="mt-4 justify-center text-center" />
                  )}
                </>
              )}
            </>
          )}
          {/* Телефон: одна тихая ссылка под примерами, по левому краю поля; на компьютере она в верхней строке. */}
          <div className="mt-2 self-stretch px-1 @2xl:hidden">
            <NextHubAllLink testId="v3-aia-all-phone" className="text-sm leading-5 font-medium text-fg-2" />
          </div>
        </div>
      </div>
    </main>
  );
}
