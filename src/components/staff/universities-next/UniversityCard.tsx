"use client";

import { PhotoCard } from "./PhotoCard";
import type { UniversityCardData } from "./university-list-types";

const CHIP = "inline-flex h-6 items-center rounded-nav bg-bg px-2 t-meta text-fg-2";
/** Сколько уровней помещается в строку карточки; остальные — «+1» с названиями в подсказке. */
const CHIPS = 2;

/** Вуз в каталоге: фото, название, где он, сколько программ и какие уровни. */
export function UniversityCard({ card }: Readonly<{ card: UniversityCardData }>) {
  const more = card.levels.slice(CHIPS);
  return (
    <PhotoCard data-university-row={card.id} href={`/universities/${card.id}`} name={card.name} photo={card.photo} hidden={card.hidden}>
      {card.place ? <p className="mt-1 truncate t-body-compact leading-5! text-fg-2">{card.place}</p> : null}
      <p className="mt-0.5 t-body-compact leading-5! tabular-nums text-fg-2">{card.programs}</p>
      {card.levels.length > 0 ? (
        <ul aria-label="Уровни программ" className="mt-auto flex flex-wrap gap-1.5 pt-3">
          {card.levels.slice(0, CHIPS).map((level) => <li key={level} className={CHIP}>{level}</li>)}
          {more.length > 0 ? <li className={`relative z-2 ${CHIP}`} title={more.join(", ")}><span aria-hidden="true">+{more.length}</span><span className="sr-only">{more.join(", ")}</span></li> : null}
        </ul>
      ) : null}
    </PhotoCard>
  );
}
