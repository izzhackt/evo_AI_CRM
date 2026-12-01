// Склейка хвоста «0 из 28» неразрывными пробелами на экране «Прогресс» CSCA (P3-4, дизайн-проверка #1634). Чистая функция; сам экран - в
// csca-review-progress.test.tsx.
import { keepCountTogether } from "@/features/learning/csca/progress-model";

const NB = " ";

describe("keepCountTogether: число не остаётся одно на строке", () => {
  it("русский хвост «{done} из {total}»: оба пробела внутри хвоста неразрывные, начало строки переносится как было", () => {
    expect(keepCountTogether("Темы с пройденным уроком: 0 из 28")).toBe(`Темы с пройденным уроком: 0${NB}из${NB}28`);
  });

  it("кыргызский хвост «{total} ичинен {done}»", () => {
    expect(keepCountTogether("Сабагы өтүлгөн темалар: 28 ичинен 0")).toBe(`Сабагы өтүлгөн темалар: 28${NB}ичинен${NB}0`);
  });

  it("хватает трёх слов; в строке короче трёх слов склеивать нечего, она остаётся как есть", () => {
    expect(keepCountTogether("0 из 28")).toBe(`0${NB}из${NB}28`);
    expect(keepCountTogether("из 28")).toBe("из 28");
    expect(keepCountTogether("28")).toBe("28");
    expect(keepCountTogether("")).toBe("");
  });

  it("повторный вызов ничего не меняет, а в строке остаётся ровно два неразрывных пробела", () => {
    const once = keepCountTogether("Темы с пройденным уроком: 12 из 28");
    expect(keepCountTogether(once)).toBe(once);
    expect(once.split(NB)).toHaveLength(3);
    expect(once.startsWith("Темы с пройденным уроком: 12")).toBe(true);
  });
});
