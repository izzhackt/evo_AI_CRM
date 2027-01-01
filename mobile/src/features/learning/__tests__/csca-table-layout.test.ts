// Таблицы теории на узком экране (аудит паритета, U13): от четырёх столбцов таблица шире 360-пунктового телефона и
// прокручивается вбок, как на вебе; до трёх столбцов прокрутки нет и слова не рвутся: столбцы не уже самого длинного слова,
// иначе строки идут карточками. Проверено на настоящих таблицах выпусков контента всех трёх предметов.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { CscaCell } from "@web/lib/portal/csca";

import { CELL_PADDING, TABLE_SCROLL_FROM, cellWidth, tableLayout, wordWidth, type TableBlock } from "@/features/learning/csca/table-layout";

const CONTENT = path.join(__dirname, "../../../../../docs/design/portal/content/csca");
// Выпуски, что лежат в репозитории: физика и химия приходят отдельными PR.
const SUBJECTS = ["math", "physics", "chemistry"].filter((subject) => existsSync(path.join(CONTENT, subject, "lessons")));

/** Таблицы выпусков как блоки теории (ключи snake_case, как в ответе сервера). */
function contentTables(): { where: string; block: TableBlock }[] {
  return SUBJECTS.flatMap((subject) => {
    const lessons = path.join(CONTENT, subject, "lessons");
    return readdirSync(lessons)
      .filter((name) => name.endsWith(".json"))
      .sort()
      .flatMap((name) => {
        const lesson = JSON.parse(readFileSync(path.join(lessons, name), "utf8")) as { blocks: { kind: string }[] };
        return lesson.blocks.flatMap((block, index) => (block.kind === "table" ? [{ where: `${subject}/${name}#${index}`, block: block as unknown as TableBlock }] : []));
      });
  });
}

/** Ширина рамки таблицы на телефоне в 360 pt: поля экрана 16 и поля листа 16 с каждой стороны, рамка 1. */
const PHONE_360 = 360 - 2 * 16 - 2 * 16 - 2;

const text = (ru: string): CscaCell => ({ ru, ky: ru });
const table = (columns: number, rows = 3): TableBlock => ({
  kind: "table",
  caption_ru: "Таблица",
  caption_ky: "Таблица",
  header: Array.from({ length: columns }, (_, i) => text(`Столбец ${i + 1}`)),
  rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => ({ tex: "1" }) as CscaCell)),
});

describe("раскладка таблицы теории", () => {
  it("выпуск содержит таблицы из двух, трёх, четырёх и пяти столбцов", () => {
    const columns = new Set(contentTables().map(({ block }) => block.header.length));
    expect([...columns].sort()).toEqual([2, 3, 4, 5]);
  });

  it("до трёх столбцов: прокрутки нет, ни один столбец не уже своего самого длинного слова", () => {
    const narrow = contentTables().filter(({ block }) => block.header.length < TABLE_SCROLL_FROM);
    for (const lang of ["ru", "ky"] as const) {
      for (const { where, block } of narrow) {
        const layout = tableLayout(block, lang, PHONE_360);
        expect([where, lang, layout.scroll]).toEqual([where, lang, false]);
        if (layout.cards) continue;
        block.header.forEach((head, column) => {
          const need = Math.max(wordWidth(head, lang, 13.5), ...block.rows.map((row) => wordWidth(row[column], lang)));
          const width = layout.widths ? layout.widths[column] : PHONE_360 / block.header.length;
          expect([where, lang, column, width >= need]).toEqual([where, lang, column, true]);
        });
      }
    }
  });

  it("крупный текст в настройках телефона (до 2x): слова всё так же не рвутся", () => {
    for (const fontScale of [1.15, 1.3, 2]) {
      for (const { where, block } of contentTables()) {
        const layout = tableLayout(block, "ru", PHONE_360, fontScale);
        if (layout.cards) continue;
        block.header.forEach((head, column) => {
          const need = Math.max(wordWidth(head, "ru", 13.5, fontScale), ...block.rows.map((row) => wordWidth(row[column], "ru", 15, fontScale)));
          const width = layout.widths ? layout.widths[column] : PHONE_360 / block.header.length;
          expect([where, fontScale, column, width >= need]).toEqual([where, fontScale, column, true]);
        });
      }
    }
  });

  it("слова трёх столбцов не помещаются: строки карточками; помещаются неравными долями: без карточек", () => {
    const long = table(3);
    long.header = [text("Классификация"), text("Преобразование"), text("Дегидрирование")];
    expect(tableLayout(long, "ru", PHONE_360)).toEqual({ widths: null, scroll: false, cards: true });
    const uneven = table(3);
    uneven.header = [text("Дегидрирование"), text("Да"), text("Нет")];
    const layout = tableLayout(uneven, "ru", PHONE_360);
    expect([layout.cards, layout.scroll]).toEqual([false, false]);
    expect(layout.widths?.[0]).toBeGreaterThan(layout.widths?.[1] ?? Infinity);
    expect((layout.widths ?? []).reduce((sum, width) => sum + width, 0)).toBeCloseTo(PHONE_360, 5);
  });

  it("от четырёх столбцов на телефоне в 360 pt таблица прокручивается вбок", () => {
    const wide = contentTables().filter(({ block }) => block.header.length >= TABLE_SCROLL_FROM);
    expect(wide.length).toBeGreaterThanOrEqual(6);
    for (const { where, block } of wide) {
      const layout = tableLayout(block, "ru", PHONE_360);
      expect([where, layout.scroll]).toEqual([where, true]);
      expect(layout.widths).toHaveLength(block.header.length);
      // Столбец не уже минимума и не шире потолка: формулы с дробями не сжимаются в щель.
      for (const width of layout.widths ?? []) expect(width).toBeGreaterThanOrEqual(84);
      expect((layout.widths ?? []).reduce((sum, width) => sum + width, 0)).toBeGreaterThan(PHONE_360);
    }
  });

  it("то же на кыргызском", () => {
    for (const { block } of contentTables().filter(({ block }) => block.header.length >= TABLE_SCROLL_FROM)) {
      expect(tableLayout(block, "ky", PHONE_360).scroll).toBe(true);
    }
  });

  it("пока ширина рамки неизвестна, таблица рисуется по содержимому и прокручивается", () => {
    expect(tableLayout(table(5), "ru", 0).scroll).toBe(true);
  });

  it("широкий экран: четыре столбца помещаются, растягиваются пропорционально и не прокручиваются", () => {
    const layout = tableLayout(table(4), "ru", 700);
    expect(layout.scroll).toBe(false);
    expect(layout.widths).toHaveLength(4);
    expect((layout.widths ?? []).reduce((sum, width) => sum + width, 0)).toBeCloseTo(700, 5);
  });

  it("порог ровно у границы: три столбца поровну, четыре по содержимому", () => {
    expect(tableLayout(table(TABLE_SCROLL_FROM - 1), "ru", PHONE_360)).toEqual({ widths: null, scroll: false, cards: false });
    expect(tableLayout(table(TABLE_SCROLL_FROM), "ru", PHONE_360).scroll).toBe(true);
  });

  it("длинный текст в ячейке расширяет столбец, но не выше потолка", () => {
    const block = table(4);
    block.rows[0][2] = text("Очень длинное объяснение условия, которое переносится по словам и не должно растянуть столбец без предела");
    const widths = tableLayout(block, "ru", PHONE_360).widths ?? [];
    expect(widths[2]).toBeGreaterThan(widths[0]);
    expect(widths[2]).toBeLessThanOrEqual(220);
  });

  it("оценка ячейки: формулу считают без команд и скобок, слова по самому длинному слову и половине строки", () => {
    expect(cellWidth({ tex: "\\frac{\\sqrt{3}}{2}" }, "ru")).toBe(2 * 8 + 2 * CELL_PADDING);
    expect(cellWidth({ ru: "Градусы", ky: "Градус" }, "ru")).toBe(7 * 8 + 2 * CELL_PADDING);
    expect(cellWidth({ ru: "Градусы", ky: "Градус" }, "ky")).toBe(6 * 8 + 2 * CELL_PADDING);
  });
});
