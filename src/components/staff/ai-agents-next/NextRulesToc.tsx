"use client";

import { Button } from "@/components/ui/button";
import type { MdHeading } from "@/lib/v3/ai-agents-view";

// Пункт оглавления — кнопка набора: длинное название переносится, а не растягивает колонку.
const ENTRY = "h-auto min-h-11 w-full justify-start px-2 py-1 text-start whitespace-normal";

/** Что попадает в оглавление: части (`#`) и разделы (`##`). Одна строка оглавления не нужна. */
export function tocSections(headings: readonly MdHeading[]): readonly MdHeading[] {
  const sections = headings.filter((heading) => heading.level <= 3);
  return sections.length < 2 ? [] : sections;
}

/**
 * Разделы правил: быстрый переход. В просмотре это ссылки на заголовки, в правке — кнопки, которые ставят курсор в
 * нужное место поля. Длинный список листается сам; на узком блоке (меньше 48rem) его нет.
 */
export function NextRulesToc({ sections, idPrefix, onPick }: Readonly<{ sections: readonly MdHeading[]; idPrefix: string; onPick?: (line: number) => void }>) {
  if (sections.length === 0) return null;
  return (
    <nav aria-label="Разделы правил" tabIndex={0} className="hidden min-h-0 overflow-y-auto overscroll-contain rounded-ctl @3xl:block" data-testid="v3-aia-rules-toc">
      <ul>
        {sections.map(({ line, level, text }) => {
          const label = <span className={level === 2 ? "t-item text-fg" : "t-body-compact ps-3"}>{text}</span>;
          return (
            <li key={line}>
              {onPick
                ? <Button type="button" variant="ghost" className={ENTRY} onClick={() => onPick(line)}>{label}</Button>
                : <Button variant="ghost" asChild className={ENTRY}><a href={`#${idPrefix}-${line}`}>{label}</a></Button>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
