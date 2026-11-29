import type { AiAgentsListResult } from "@/lib/ai-agents/contract";
import { AI_AGENTS_HUB_HREF } from "@/lib/v3/ai-agents-view";

import type { NextAgentsHasDefault } from "./agent-defaults";
import { hubWeekLine, type HubRunning } from "./hub-model";
import { NextHub } from "./NextHub";
import { NextHubHeader } from "./NextHubHeader";
import { NextNotReady, NextPreviewLine, NextUnavailable } from "./NextNotices";

/**
 * Страница «ИИ-агенты» (вид v2 «тихая шапка», холст владельца 27.11.2026): колонка 720 px по центру рабочей области, тихая
 * шапка и то, что прочиталось, — хаб, «раздел готовится» или отказ. Раскладка телефона и компьютера — по ширине колонки
 * (`@container`, порог `@2xl`), а не окна: меню слева забирает свою ширину.
 */
export function NextAgentsView({
  read,
  running = {},
  faces = [],
  runtimeConfigured,
  preview,
  hasDefault,
}: Readonly<{
  read: Readonly<{ status: "available"; data: AiAgentsListResult }> | Readonly<{ status: "not_ready" | "denied" | "missing" | "unavailable" }>;
  /** Чем занят работающий агент (повод и начало запуска); пусто — строка говорит то, что знает список. */
  running?: HubRunning;
  /** Инициалы адресатов свежих черновиков для островка. */
  faces?: readonly string[];
  runtimeConfigured: boolean;
  preview: boolean;
  hasDefault: NextAgentsHasDefault;
}>) {
  const list = read.status === "available" ? read.data : null;
  return (
    <main data-testid="v3-ai-agents" className="@container mx-auto w-full max-w-[48rem] px-4 py-8 sm:px-6">
      <NextHubHeader week={list ? hubWeekLine(list) : null} />
      <div className="mt-4 grid min-w-0 gap-4">
        {preview ? <NextPreviewLine /> : null}
        {list ? (
          <NextHub list={list} running={running} faces={faces} runtimeConfigured={runtimeConfigured} preview={preview} hasDefault={hasDefault} />
        ) : read.status === "not_ready" ? (
          <NextNotReady />
        ) : (
          <NextUnavailable what="агентов" retryHref={AI_AGENTS_HUB_HREF} denied={read.status === "denied"} />
        )}
      </div>
    </main>
  );
}
