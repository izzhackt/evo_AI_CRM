"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeftIcon, SquarePenIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AI_AGENTS_HUB_HREF, type AiAgentConversationRow } from "@/lib/v3/ai-agents-view";

import type { ChatAgentOption } from "./chat-model";
import type { HubGlyph, HubStatus } from "./hub-model";
import { NextChatGroups } from "./NextChatGroups";
import { NextChatSwitcher } from "./NextChatSwitcher";

/**
 * Боковая панель чата (холст «Чат C v2», как у ChatGPT): «← ИИ-агенты» (на хаб), агент со словом состояния и меню агентов
 * роли, «Новый чат», свои разговоры по дням. На компьютере — колонка 260 px на цвете стола, на телефоне то же — в листе за
 * «≡» (`close` — его «Закрыть»). Список длиннее окна прокручивается сам, верх панели остаётся на месте.
 */
export function NextChatSidebar({
  current, agents, rows, activeId, now, fresh, locked, hrefOf, onSelect, onNew, close = null,
}: Readonly<{
  current: Readonly<{ key: ChatAgentOption["key"]; title: string; glyph: HubGlyph; status: HubStatus | null }>;
  agents: readonly ChatAgentOption[];
  rows: readonly AiAgentConversationRow[];
  activeId: string | null;
  now: string;
  /** Открыт новый (пустой) чат: «Новый чат» отмечен как текущий. */
  fresh: boolean;
  /** Писать агенту нельзя: ни «Нового чата», ни разговоров — только выход и агент. */
  locked: boolean;
  hrefOf: (runId: string) => string;
  onSelect: (runId: string) => void;
  onNew: () => void;
  close?: ReactNode;
}>) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 px-3 pb-5 pt-4">
      <div className="flex shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-1">
          <Link
            href={AI_AGENTS_HUB_HREF}
            className="inline-flex min-h-11 items-center gap-2 rounded-nav ps-2 pe-3 t-label text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg motion-reduce:transition-none"
            data-testid="v3-aia-chat-back"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-[18px]" />
            ИИ-агенты
          </Link>
          {close}
        </div>
        <NextChatSwitcher current={current} options={agents} />
        {locked ? null : (
          <Button
            type="button"
            variant="outline"
            onClick={onNew}
            aria-current={fresh ? "true" : undefined}
            className={cn(
              "w-full justify-start gap-2.5 px-3 text-fg active:scale-100",
              fresh ? "border-transparent bg-accent-weak hover:bg-accent-weak hover:text-fg" : "border-border-strong hover:border-control-edge hover:bg-surface hover:text-fg",
            )}
            data-testid="v3-aia-new"
          >
            <SquarePenIcon aria-hidden="true" className="size-[18px]" />
            <span className={fresh ? "t-item" : undefined}>Новый чат</span>
          </Button>
        )}
      </div>
      {locked ? null : (
        <div role="region" aria-label="Мои разговоры" tabIndex={0} className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 focus-visible:outline-offset-[-2px]">
          <NextChatGroups rows={rows} activeId={activeId} now={now} hrefOf={hrefOf} onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}
