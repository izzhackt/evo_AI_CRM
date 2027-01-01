/*
 * Построчное сравнение двух текстов («Правила агента»: свои против стандартных). Наибольшая общая подпоследовательность
 * строк: тексты — сотни строк, квадратичной таблицы хватает, ради этого пакет не нужен. Пустые строки не сравниваются:
 * агенту они ничего не говорят, а в отличиях только шумят.
 */

export type DiffLine = Readonly<{ kind: "same" | "own" | "standard"; text: string }>;

export type DiffBlock = DiffLine | Readonly<{ kind: "skip"; count: number }>;

const lines = (text: string): string[] => text.split(/\r\n?|\n/u).map((line) => line.trimEnd()).filter((line) => line.trim() !== "");

/** Строки по порядку: общие, только в своём тексте (`own`) и только в стандартном (`standard`). */
export function diffLines(standard: string, own: string): DiffLine[] {
  const a = lines(standard);
  const b = lines(own);
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      result.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) {
      result.push({ kind: "standard", text: a[i] });
      i += 1;
    } else {
      result.push({ kind: "own", text: b[j] });
      j += 1;
    }
  }
  return result;
}

/**
 * Только отличия: строка до и после каждого и ближайший заголовок над ним, чтобы было видно, о чём речь; остальное —
 * «без изменений: N». Пустой список — отличий нет.
 */
export function diffBlocks(diff: readonly DiffLine[]): DiffBlock[] {
  const keep = diff.map(() => false);
  diff.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let near = Math.max(0, index - 1); near <= Math.min(diff.length - 1, index + 1); near += 1) keep[near] = true;
    for (let above = index; above >= 0; above -= 1) {
      if (diff[above].text.startsWith("#")) {
        keep[above] = true;
        break;
      }
    }
  });
  if (!keep.includes(true)) return [];
  const blocks: DiffBlock[] = [];
  let skipped = 0;
  diff.forEach((line, index) => {
    if (!keep[index]) {
      skipped += 1;
      return;
    }
    if (skipped > 0) blocks.push({ kind: "skip", count: skipped });
    skipped = 0;
    blocks.push(line);
  });
  if (skipped > 0) blocks.push({ kind: "skip", count: skipped });
  return blocks;
}
