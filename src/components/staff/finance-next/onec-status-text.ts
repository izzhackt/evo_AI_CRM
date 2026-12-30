import type { OnecAction, OnecStatus } from "@/lib/integrations/onec/model";

const WORDS: Readonly<Record<OnecAction, string>> = { new: "добавить", changed: "изменить", cancelled: "отменить" };
/** «2026-12-30» → «30.12.2026»: дата из базы уже по Бишкеку, часовой пояс не переводим. */
const day = (value: string) => `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;

/** «Выгружено до 30.12.2026 (Имя). С тех пор: добавить 3, изменить 1.» — одна строка под заголовком. */
export function onecStatusText(status: OnecStatus): string {
  if (!status.last) return "Ещё не выгружали. Выберите период: более ранние записи в 1С не попадут.";
  const since = (["new", "changed", "cancelled"] as const).flatMap((action) => {
    const count = (status.pending ?? []).filter((item) => item.action === action).reduce((sum, item) => sum + item.count, 0);
    return count ? [`${WORDS[action]} ${count}`] : [];
  });
  const who = status.last.by ? ` · ${status.last.by}` : "";
  return `Выгружено до ${day(status.last.periodTo)}${who}. ${since.length ? `С тех пор: ${since.join(", ")}.` : "Новых записей нет."}`;
}
