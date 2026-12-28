"use client";

import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { cn } from "@/lib/utils";

import type { HubPick, HubStart } from "./hub-start";
import { ASSISTANT_HREF, ASSISTANT_TITLE } from "./NextHubHeader";
import { NextHubCheck, NextHubSign, NextHubTile } from "./NextHubParts";
import { useScrollable } from "./use-scrollable";

/**
 * Ячейка ряда (холст P3 «Премиум»): 86 px на телефоне — четыре агента в одну строку на 393 px; на компьютере не уже 96 px
 * (короткие имена: пять плиток и «+» ложатся в одну строку и на окне 1024 px), от `@4xl` — не уже 136 px (полные имена).
 * Плитка по центру, имя под ней. Скругление 16 px — по нему идёт рамка фокуса всей ячейки.
 */
const CELL = "flex w-[5.375rem] flex-none flex-col items-center rounded-2xl px-1 pt-2 pb-1 text-center @2xl:w-auto @2xl:min-w-[6rem] @2xl:max-w-[11rem] @2xl:px-2 @4xl:min-w-[8.5rem]";

/** Имя плитки целиком — для читалки и подсказки под курсором: «Куратор Китай — последний запуск не удался». */
const labelOf = (pick: HubPick) => (pick.state ? `${pick.title} — ${pick.state}` : pick.title);

/**
 * Плитка со знаком в углу и имя (решение Айвара 29.11.2026: слова состояния под плитками нагружали страницу). Имя для
 * читалки — полное и с состоянием («Куратор Китай — последний запуск не удался»), глазами до `@4xl` — короткое («Китай»):
 * видимое слово входит в имя кнопки. Знак — рисунок: что он значит, сказано в имени, подсказке, строке поля выбранного агента и
 * на «Всех агентах». Агент, который сейчас не берёт поручение, — плоская плитка пунктиром и серое имя (сплошными токенами).
 */
function Face({ pick }: Readonly<{ pick: HubPick }>) {
  return (
    <>
      <span className="relative">
        <NextHubTile glyph={pick.glyph} size="pick" muted={!pick.usable} />
        {pick.sign ? <NextHubSign sign={pick.sign} testId={`v3-aia-sign-${pick.key}`} /> : null}
        <NextHubCheck />
      </span>
      <span className={cn("mt-4 block max-w-full truncate text-sm leading-5 font-medium group-aria-pressed/tile:font-semibold group-aria-pressed/tile:text-fg", pick.usable ? "text-fg-2" : "text-fg-3")}>
        <span className="sr-only">{labelOf(pick)}</span>
        <span aria-hidden="true" className="@4xl:hidden">{pick.short}</span>
        <span aria-hidden="true" className="hidden @4xl:inline">{pick.title}</span>
      </span>
    </>
  );
}

/**
 * «Помощник в чате ОП» (решение владельца 26.12.2026, название 27.12): не агент каталога и поручений не берёт, поэтому плитка — ссылка на
 * его страницу `/ai-agent`, а не кнопка выбора. Только у отдела продаж и администратора (28.12.2026) и только на компьютере:
 * CRM — для ноутбука.
 */
function AssistantTile() {
  return (
    <Link href={ASSISTANT_HREF} title={ASSISTANT_TITLE} data-testid="v3-aia-assistant" className={cn(CELL, "group/assistant hidden text-fg @2xl:flex")}>
      <NextHubTile glyph={{ kind: "assistant" }} size="pick" />
      <span className="mt-4 block max-w-full truncate text-sm leading-5 font-medium text-fg-2 group-hover/assistant:text-fg">
        <span className="sr-only">{ASSISTANT_TITLE}</span>
        <span aria-hidden="true" className="@4xl:hidden">Помощник</span>
        <span aria-hidden="true" className="hidden @4xl:inline">Помощник в чате ОП</span>
      </span>
      </Link>
  );
}

/** «+» агентов без правил (только администратору): за чертой, ведёт в «Правила агента» первого из них. На телефоне её нет. */
function RulesTile({ rules }: Readonly<{ rules: NonNullable<HubStart["rules"]> }>) {
  return (
    <>
      <span aria-hidden="true" className="mx-2 mt-4 hidden h-10 w-px shrink-0 bg-border @2xl:block" />
      <Link href={rules.href} data-testid="v3-aia-rules-pick" className={cn(CELL, "group/rules hidden text-fg @2xl:flex")}>
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-[18px] border border-dashed border-border-strong text-fg-3 transition-colors duration-150 group-hover/rules:border-control-edge group-hover/rules:text-fg motion-reduce:transition-none">
          <PlusIcon className="size-5" strokeWidth={1.75} />
        </span>
        <span className="mt-4 block max-w-full truncate text-sm leading-5 font-medium text-fg-2">
          {rules.label}<span className="sr-only">: правил пока нет, {rules.count === 1 ? "выключен" : "выключены"}.</span>
        </span>
        <span className="mt-0.5 t-caption font-medium text-fg underline-offset-[3px] group-hover/rules:underline">Написать правила</span>
      </Link>
    </>
  );
}

/**
 * Ряд «Кому поручить» над полем (хаб C): одна плитка на агента роли — настоящие кнопки `aria-pressed`, выбранная в тёмном
 * кольце; выбор меняет поле поручения. Без `onSelect` (поручить сейчас некому) — тот же ряд списком, без кнопок. На телефоне ряд,
 * который не помещается, листается вбок: у него фокус и имя, только пока он прокручивается (`useScrollable`); на компьютере
 * плитки переносятся по центру.
 */
export function NextHubTiles({ picks, rules, assistant, selected, onSelect }: Readonly<{
  picks: readonly HubPick[];
  rules: HubStart["rules"];
  /** Сотруднику открыт «Помощник в чате ОП» — его плитка последней в ряду. */
  assistant: boolean;
  /** Выбранный агент; после «×» у упоминания в поле — никто (`undefined`), ни одна плитка не нажата. */
  selected?: AiAgentKey;
  onSelect?: (key: AiAgentKey) => void;
}>) {
  const [row, scrolls] = useScrollable<HTMLDivElement>(picks.map((pick) => pick.key).join());
  return (
    <div className="v3-aia-picks mt-8 flex w-full items-start justify-center self-stretch @2xl:mt-10" data-testid="v3-aia-picks">
      <div
        ref={row}
        role={onSelect ? "group" : "list"}
        aria-label={onSelect ? "Кому поручить" : "Агенты"}
        tabIndex={scrolls ? 0 : undefined}
        className="-mx-4 flex min-w-0 flex-1 justify-center-safe gap-0 overflow-x-auto px-4 py-2 [scrollbar-width:none] focus-visible:-outline-offset-2 @2xl:mx-0 @2xl:flex-initial @2xl:flex-wrap @2xl:gap-x-2 @2xl:gap-y-4 @2xl:overflow-visible @2xl:p-0 [&::-webkit-scrollbar]:hidden"
      >
        {picks.map((pick) => (onSelect ? (
          <Button
            key={pick.key}
            type="button"
            variant="ghost"
            aria-pressed={pick.key === selected}
            onClick={() => onSelect(pick.key)}
            title={labelOf(pick)}
            data-testid={`v3-aia-pick-${pick.key}`}
            className={cn(CELL, "group/tile h-auto min-w-0 justify-start gap-0 border-0 bg-transparent whitespace-normal hover:bg-transparent")}
          >
            <Face pick={pick} />
          </Button>
        ) : (
          <div key={pick.key} role="listitem" title={labelOf(pick)} className={CELL} data-testid={`v3-aia-pick-${pick.key}`}>
            <Face pick={pick} />
          </div>
        )))}
        {!assistant ? null : onSelect ? <AssistantTile /> : <div role="listitem" className="contents"><AssistantTile /></div>}
      </div>
      {rules ? <RulesTile rules={rules} /> : null}
    </div>
  );
}
