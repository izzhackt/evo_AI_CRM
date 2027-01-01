/**
 * Коды переноса по доске и закрытия дела — поля событий «Истории» `stage_change` и `closure_detail` (журнал дела). Значения —
 * машинные коды из записи события, без заметки; слова строит `case-event-words.ts`. Клиент-безопасный: без server-only и
 * Supabase, его разбирает и тест на настоящем ответе. Чтение терпимое: незнакомое — null, строка остаётся словами действия.
 */

export type CaseStageChange = Readonly<{ from: string | null; to: string | null; hiddenBefore: boolean; hiddenAfter: boolean }>;
export type CaseClosureDetail = Readonly<{ from: string | null; state: string | null; outcome: string | null }>;

const CODE = /^[a-z_]{1,64}$/u;
const code = (value: unknown): string | null => (typeof value === "string" && CODE.test(value) ? value : null);

function plain(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function parseCaseStageChange(value: unknown): CaseStageChange | null {
  const row = plain(value);
  if (!row) return null;
  return Object.freeze({
    from: code(row.from), to: code(row.to),
    hiddenBefore: row.hidden_before === true, hiddenAfter: row.hidden_after === true,
  });
}

export function parseCaseClosureDetail(value: unknown): CaseClosureDetail | null {
  const row = plain(value);
  if (!row) return null;
  return Object.freeze({ from: code(row.from), state: code(row.state), outcome: code(row.outcome) });
}
