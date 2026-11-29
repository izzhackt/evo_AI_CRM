"use client";

import Link from "next/link";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { AiAgentKey } from "@/lib/ai-agents/contract";

import type { ChatAgentOption } from "./chat-model";
import type { HubGlyph, HubStatus } from "./hub-model";
import { NextChatTile } from "./NextChatTile";
import { NextHubStatus } from "./NextHubParts";

type Current = Readonly<{ key: AiAgentKey; title: string; glyph: HubGlyph; status: HubStatus | null }>;

/** Плитка, имя и слово состояния агента: лицо переключателя и строка, когда переключать некого. */
function Face({ agent }: Readonly<{ agent: Current }>) {
  return (
    <>
      <NextChatTile glyph={agent.glyph} size="md" />
      <span className="flex min-w-0 flex-col text-start">
        <span className="truncate t-item text-fg"><span className="sr-only">Агент: </span>{agent.title}</span>
        {agent.status ? <span className="t-caption"><NextHubStatus status={agent.status} compact /></span> : null}
      </span>
    </>
  );
}

/**
 * Агент чата в боковой панели (холст «Чат C v2»): плитка, имя и состояние словом; нажатие открывает меню агентов роли —
 * только тех, кого сотруднику можно (`aiAgentKeysFor`, правило владельца 27.11.2026), — и ведёт в чат выбранного. Текущий
 * отмечен галочкой и `aria-current`. Переключать некого (агент роли один) — меню нет, остаётся строка с агентом.
 */
export function NextChatSwitcher({ current, options }: Readonly<{ current: Current; options: readonly ChatAgentOption[] }>) {
  if (!options.some((option) => option.key !== current.key)) {
    return <div className="grid min-h-14 grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-2 ps-2.5 pe-2 py-1.5" data-testid="v3-aia-agent-current"><Face agent={current} /></div>;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="relative grid min-h-14 w-full grid-cols-[2.25rem_minmax(0,1fr)_1.125rem] items-center gap-x-2 rounded-ctl ps-2.5 pe-2 py-1.5 transition-colors hover:bg-surface-2 data-[state=open]:bg-surface-2 motion-reduce:transition-none"
        data-testid="v3-aia-agent-switch"
      >
        <Face agent={current} />
        <ChevronsUpDownIcon aria-hidden="true" className="size-[18px] text-fg-3" />
        <span className="sr-only">: сменить агента</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-64 p-1.5" aria-label="Агенты">
        {options.map((option) => {
          const here = option.key === current.key;
          return (
            <DropdownMenuItem key={option.key} asChild className="grid min-h-[3.25rem] grid-cols-[1.75rem_minmax(0,1fr)_1rem] gap-x-2.5 px-2 py-1.5">
              <Link href={option.href} aria-current={here ? "page" : undefined} data-testid={`v3-aia-agent-option-${option.key}`}>
                <NextChatTile glyph={option.glyph} quiet />
                <span className="flex min-w-0 flex-col">
                  <span className={`truncate text-fg ${here ? "t-item" : "t-label"}`}>{option.title}</span>
                  {option.status ? <span className="t-caption"><NextHubStatus status={option.status} compact /></span> : null}
                </span>
                {here ? <CheckIcon aria-hidden="true" className="size-4 text-fg" /> : <span aria-hidden="true" />}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
