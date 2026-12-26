/**
 * Строки полей слева на карточке лида (решение владельца 27.12.2026): плотный список «подпись — значение». Мышью строка
 * 32 px, на сенсорном экране поля и кнопки 44 px. В покое у поля нет ни рамки, ни подложки, они появляются при наведении
 * и фокусе (рамку фокуса рисует globals.css). Пустое значение читается как «—».
 */
export const FIELD_ROW = "grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-2";

/** Подпись в высоту поля: у текста в несколько строк она остаётся у первой. */
export const FIELD_LABEL = "flex min-h-8 items-center t-caption text-fg-2 pointer-coarse:min-h-11";

/** На 7 px левее колонки (рамка 1 px и отступ 6 px): значение в поле стоит вровень с простым текстом соседних строк. */
export const FIELD_VALUE = "-ml-[7px] flex min-w-0 items-start gap-1";

/** Вид поля поверх примитивов shadcn: `hover:bg-surface-2` у них уже есть, здесь к нему тонкая рамка. */
export const FIELD_BOX =
  "border-transparent bg-transparent px-1.5 text-sm hover:border-border-strong focus:bg-surface disabled:border-transparent disabled:bg-transparent pointer-coarse:min-h-11";

/** Кнопка рядом с полем или под полями. */
export const FIELD_BUTTON = "h-8 px-3 pointer-coarse:h-11";

/**
 * Ряд действий под полями; кнопку оплаты отдаёт страница, поэтому высота задаётся здесь, всем кнопкам и ссылкам ряда.
 * По тегу, а не по `data-slot`: у кнопки-открывалки панели (`SheetTrigger asChild`) он другой.
 */
export const FIELD_ACTIONS =
  "mt-1.5 flex flex-wrap gap-2 border-t border-border pt-2 empty:hidden [&>:is(a,button)]:h-8 [&>:is(a,button)]:px-3 pointer-coarse:[&>:is(a,button)]:h-11";

/** Действие внутри строки об ошибке. */
export const FIELD_LINK = "inline-flex min-h-8 items-center underline underline-offset-4 pointer-coarse:min-h-11";
