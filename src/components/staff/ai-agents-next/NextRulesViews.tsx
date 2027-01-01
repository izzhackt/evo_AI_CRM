"use client";

import { ChevronDownIcon } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { diffBlocks, diffLines, type DiffLine } from "@/lib/v3/line-diff";

import { Markdown } from "@/components/staff/ai-agents/Markdown";

const MARK: Record<DiffLine["kind"], string> = { own: "+", standard: "−", same: "" };
const SPOKEN: Record<DiffLine["kind"], string> = { own: "Только в вашем тексте: ", standard: "Только в стандартных: ", same: "" };
// Решётки снимаются только у заголовка: «#1 правило» — это текст.
const HEADING = /^#{1,6}\s+/u;

/** Правила словами, с заголовками и списками (13.11.2026): решётки разметки на экране читались как код. Своей прокрутки нет (27.12.2026). */
export function RulesText({ text, idPrefix }: Readonly<{ text: string; idPrefix: string }>) {
  return (
    <div className="min-w-0" role="region" aria-label="Текст правил агента" data-testid="v3-aia-instructions-view">
      {text.trim() ? <Markdown source={text} headingIdPrefix={idPrefix} /> : <p className="t-body-compact text-fg-2">Текста пока нет.</p>}
    </div>
  );
}

/** Свёрнутый блок в главной колонке: раскрывается на месте, без боковой панели. */
export function RulesDisclosure({ label, note, testId, children }: Readonly<{ label: string; note?: string; testId: string; children: ReactNode }>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="min-w-0 rounded-ctl border border-border" data-testid={testId}>
      <Button type="button" variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="h-auto min-h-11 w-full flex-wrap justify-start gap-x-2 whitespace-normal px-3 text-left aria-expanded:bg-transparent aria-expanded:hover:bg-surface-2">
        <ChevronDownIcon aria-hidden="true" className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        <span>{label}</span>
        {note ? <span className="t-caption text-fg-3">{note}</span> : null}
      </Button>
      <div id={id} hidden={!open} className="border-t border-border p-3">{open ? children : null}</div>
    </div>
  );
}

/** Отличия сохранённых правил от стандартных (план владельца 01.01.2027): свои строки — «+», убранные стандартные — зачёркнуты. */
export function RulesDiff({ standard, own }: Readonly<{ standard: string; own: string }>) {
  const blocks = useMemo(() => diffBlocks(diffLines(standard, own)), [standard, own]);
  if (blocks.length === 0) return <p className="t-body-compact text-fg-2" data-testid="v3-aia-instructions-diff">Отличий от стандартных нет.</p>;
  return (
    <div className="grid min-w-0 gap-3" data-testid="v3-aia-instructions-diff">
      <p className="flex flex-wrap gap-x-4 t-caption text-fg-3"><span>+ только у вас</span><span>− только в стандартных</span></p>
      <ul className="grid gap-1 t-body-compact">
        {blocks.map((block, index) => block.kind === "skip" ? (
          <li key={index} className="pl-6 t-caption text-fg-3">Строк без изменений: {block.count}</li>
        ) : (
          <li key={index} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-1">
            <span aria-hidden="true">{MARK[block.kind]}</span>
            <span className={cn("min-w-0 whitespace-pre-wrap break-words", block.kind !== "own" && "text-fg-3", block.kind === "standard" && "line-through", HEADING.test(block.text) && "font-semibold")}>
              <span className="sr-only">{SPOKEN[block.kind]}</span>
              {block.text.replace(HEADING, "")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Вкладка «Отличия»: чем сохранённое отличается от стандартного, и весь стандартный текст, если нужен целиком. */
export function RulesCompare({ standard, own, unsaved, idPrefix }: Readonly<{ standard: string; own: string; unsaved: boolean; idPrefix: string }>) {
  return (
    <div className="grid min-w-0 gap-3">
      {unsaved ? <p className="t-caption text-fg-3">Сравнивается сохранённый текст, без несохранённых правок.</p> : null}
      <RulesDiff standard={standard} own={own} />
      <RulesDisclosure label="Стандартный текст целиком" testId="v3-aia-standard">
        <Markdown source={standard} headingIdPrefix={idPrefix} />
      </RulesDisclosure>
    </div>
  );
}
