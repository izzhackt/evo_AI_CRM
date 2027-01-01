// Раскладка таблицы теории на узком экране (аудит паритета, U13; веб: `.cs-table-wrap` с `overflow-x: auto`). Начиная с
// четырёх столбцов, как на вебе, каждый столбец получает ширину по самой длинной ячейке, и таблица шире экрана прокручивается
// вбок. До трёх столбцов прокрутки нет: столбцы делят ширину поровну, но не уже своего самого длинного слова (iOS не умеет
// переносить по слогам и рвала слово посередине), а если слова всё равно не помещаются, строки показываются карточками.
// Ширину текста считают доли кегля по группам знаков шрифта Golos с учётом размера текста в настройках телефона: расчёт чистый
// и не ждёт отрисовки.
import { splitMathText, type CscaCell, type CscaTheoryBlock } from "@web/lib/portal/csca";

export type TableBlock = Extract<CscaTheoryBlock, { kind: "table" }>;

/** С этого числа столбцов таблица ширится по содержимому и прокручивается: на телефоне в 360 pt четыре равных столбца тесны для дробей. */
export const TABLE_SCROLL_FROM = 4;
/** Поля ячейки слева и справа. */
export const CELL_PADDING = 12;
const MIN_COLUMN = 84;
const MAX_COLUMN = 220;
/** Ширина одного знака текста ячейки (шрифт 15 pt), pt. */
const CHAR = 8;

/** Во сколько раз текст ячейки растёт по настройке телефона самое большее (`Text`: `secondary` и `caption`). */
export const MAX_CELL_SCALE = 2;
/** Кегли ячейки (`secondary`) и шапки (`caption`, жирный) из токенов темы. */
const BODY_SIZE = 15;
const HEAD_SIZE = 13.5;
const NARROW = "ijlrftI.,:;'!|()[]·-–/ ₀₁₂₃₄₅₆₇₈₉";
const WIDE = "mwMWшщжыюмфШЩЖЫЮМФ→⇌—";

function textWidth(word: string, size: number): number {
  let em = 0;
  for (const char of word) em += NARROW.includes(char) ? 0.38 : WIDE.includes(char) ? 0.86 : /[A-ZА-ЯЁҢӨҮ]/u.test(char) ? 0.69 : /[0-9]/u.test(char) ? 0.6 : 0.57;
  return em * size;
}

/** Ширина самого длинного неразрывного куска ячейки вместе с полями: уже столбец быть не может. */
export function wordWidth(cell: CscaCell, lang: "ru" | "ky", size: number = BODY_SIZE, scale = 1): number {
  if ("tex" in cell) return formulaLength(cell.tex) * CHAR * scale + 2 * CELL_PADDING;
  const words = splitMathText(cell[lang]).flatMap((part) =>
    part.math ? [formulaLength(part.value) * CHAR] : part.value.split(/\s+|(?<=[-/])/u).map((word) => textWidth(word, size)));
  return Math.ceil(Math.max(0, ...words) * 1.04 * scale) + 2 * CELL_PADDING;
}

/** Делит ширину так, что каждый столбец не уже своего минимума, а остальные равны. Сумма минимумов не больше ширины. */
function share(mins: readonly number[], available: number): number[] {
  const widths = mins.map(() => 0);
  let rest = available;
  const order = mins.map((_, column) => column).sort((a, b) => mins[b] - mins[a]);
  order.forEach((column, index) => {
    widths[column] = Math.max(mins[column], rest / (order.length - index));
    rest -= widths[column];
  });
  return widths;
}

/** Сколько знаков занимает формула на экране: дробь, корень и скобки стоят этажами, поэтому команды и скобки не считаются. */
function formulaLength(tex: string): number {
  return tex
    .replace(/\\(?:frac|sqrt|left|right|quad)\b/gu, "")
    .replace(/\\[A-Za-z]+/gu, "x")
    .replace(/[{}^_]/gu, "").length;
}

/** Оценка ширины ячейки в pt вместе с полями. */
export function cellWidth(cell: CscaCell, lang: "ru" | "ky", scale = 1): number {
  if ("tex" in cell) return formulaLength(cell.tex) * CHAR * scale + 2 * CELL_PADDING;
  // Слова переносятся: ширину задаёт самое длинное слово, но не больше половины длины строки (вторая половина уйдёт на перенос).
  const text = cell[lang];
  const longestWord = Math.max(...text.split(/\s+/u).map((word) => word.length));
  return Math.max(longestWord, Math.ceil(text.length / 2)) * CHAR * scale + 2 * CELL_PADDING;
}

export type TableLayout = Readonly<{
  /** Ширины столбцов в pt; `null` - столбцы делят ширину поровну. */
  widths: readonly number[] | null;
  /** Таблица шире экрана и прокручивается вбок. */
  scroll: boolean;
  /** Строки показываются карточками: слова трёх столбцов не помещаются в ширину. */
  cards: boolean;
}>;

/**
 * `available` - ширина рамки таблицы на экране (0, пока она не известна: тогда таблица рисуется по содержимому), `fontScale` -
 * размер текста из настроек телефона.
 */
export function tableLayout(block: TableBlock, lang: "ru" | "ky", available: number, fontScale = 1): TableLayout {
  const columns = block.header.length;
  const scale = Math.min(fontScale, MAX_CELL_SCALE);
  const mins = block.header.map((_, column) =>
    Math.max(wordWidth(block.header[column], lang, HEAD_SIZE, scale), ...block.rows.map((row) => wordWidth(row[column], lang, BODY_SIZE, scale))));
  if (columns < TABLE_SCROLL_FROM) {
    if (available <= 0 || mins.every((min) => min <= available / columns)) return { widths: null, scroll: false, cards: false };
    const fits = mins.reduce((sum, width) => sum + width, 0) <= available;
    return fits ? { widths: share(mins, available), scroll: false, cards: false } : { widths: null, scroll: false, cards: true };
  }
  const natural = block.header.map((_, column) => {
    const widest = Math.max(cellWidth(block.header[column], lang, scale), ...block.rows.map((row) => cellWidth(row[column], lang, scale)));
    return Math.max(mins[column], Math.min(MAX_COLUMN * scale, Math.max(MIN_COLUMN * scale, Math.ceil(widest))));
  });
  const total = natural.reduce((sum, width) => sum + width, 0);
  // Таблица уже экрана: растягиваем столбцы пропорционально, прокрутка не нужна.
  if (available > 0 && total <= available) return { widths: natural.map((width) => (width / total) * available), scroll: false, cards: false };
  return { widths: natural, scroll: true, cards: false };
}
