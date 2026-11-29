"use client";

import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AiAgentKey } from "@/lib/ai-agents/contract";
import { cn } from "@/lib/utils";

import type { HubPick, HubStart } from "./hub-start";
import { NextHubSign, NextHubTile } from "./NextHubParts";
import { useScrollable } from "./use-scrollable";

/**
 * Ячейка ряда: 84 px на телефоне, 148 px на широком экране (холст), 136 px между ними — чтобы четыре агента и «+» стояли одной
 * строкой и в окне 1024 px. Плитка по центру, имя под ней. Скругление — контрола набора (`rounded-ctl` у `Button`): по нему
 * идёт рамка фокуса всей ячейки.
 */
const CELL = "flex w-[5.25rem] flex-none flex-col items-center rounded-ctl px-1 pt-1.5 pb-0.5 text-center @2xl:w-[8.5rem] @4xl:w-[9.25rem]";

/** Имя плитки целиком — для читалки и подсказки под курсором: «Куратор Китай — последний запуск не удался». */
const labelOf = (pick: HubPick) => (pick.state ? `${pick.title} — ${pick.state}` : pick.title);

/**
 * Плитка со знаком в углу и имя (решение Айвара 29.11.2026: слова состояния под плитками нагружали страницу). Имя для
 * читалки — полное и с состоянием («Куратор Китай — последний запуск не удался»), глазами на телефоне — короткое («Китай»):
 * видимое слово входит в имя кнопки. Знак — рисунок: что он значит, сказано в имени, подсказке, строке поля выбранного агента и
 * на «Всех агентах».
 */
function Face({ pick }: Readonly<{ pick: HubPick }>) {
  return (
    <>
      <span className="relative">
        <NextHubTile glyph={pick.glyph} size="pick" />
        {pick.sign ? <NextHubSign sign={pick.sign} testId={`v3-aia-sign-${pick.key}`} /> : null}
      </span>
      <span className="mt-2.5 block max-w-full truncate t-caption text-fg-2 group-aria-pressed/tile:font-semibold group-aria-pressed/tile:text-fg">
        <span className="sr-only">{labelOf(pick)}</span>
        <span aria-hidden="true" className="@2xl:hidden">{pick.short}</span>
        <span aria-hidden="true" className="hidden @2xl:inline">{pick.title}</span>
      </span>
    </>
  );
}

/** «+» агентов без правил (только администратору): за чертой, ведёт в «Правила агента» первого из них. На телефоне её нет. */
function RulesTile({ rules }: Readonly<{ rules: NonNullable<HubStart["rules"]> }>) {
  return (
    <>
      <span aria-hidden="true" className="mx-2 mt-3 hidden h-10 w-px shrink-0 bg-border @2xl:block" />
      <Link href={rules.href} data-testid="v3-aia-rules-pick" className={cn(CELL, "group/rules hidden text-fg @2xl:flex")}>
        <span aria-hidden="true" className="flex size-[3.25rem] items-center justify-center rounded-2xl border-[1.5px] border-dashed border-border-strong text-fg-3 transition-colors duration-150 group-hover/rules:border-control-edge group-hover/rules:text-fg motion-reduce:transition-none">
          <PlusIcon className="size-5" strokeWidth={1.75} />
        </span>
        <span className="mt-2.5 block max-w-full truncate t-caption text-fg-2">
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
export function NextHubTiles({ picks, rules, selected, onSelect }: Readonly<{
  picks: readonly HubPick[];
  rules: HubStart["rules"];
  selected?: AiAgentKey;
  onSelect?: (key: AiAgentKey) => void;
}>) {
  const [row, scrolls] = useScrollable<HTMLDivElement>(picks.map((pick) => pick.key).join());
  return (
    <div className="mt-5 flex w-full items-start justify-center self-stretch @2xl:mt-7" data-testid="v3-aia-picks">
      <div
        ref={row}
        role={onSelect ? "group" : "list"}
        aria-label={onSelect ? "Кому поручить" : "Агенты"}
        tabIndex={scrolls ? 0 : undefined}
        className="-mx-4 flex min-w-0 flex-1 justify-center-safe gap-0.5 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] focus-visible:-outline-offset-2 @2xl:mx-0 @2xl:flex-initial @2xl:flex-wrap @2xl:gap-x-0 @2xl:gap-y-3 @2xl:overflow-visible @2xl:p-0 [&::-webkit-scrollbar]:hidden"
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
      </div>
      {rules ? <RulesTile rules={rules} /> : null}
    </div>
  );
}
