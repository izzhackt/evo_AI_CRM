/**
 * Отчёты ОП «Директора» (513): рядом с машинным кодом этапа, источника или причины — слово из тех же словарей, что у
 * экранов CRM, чтобы коды из базы не попадали в отчёт. Форма ответа не та — возвращается как есть (это только подписи).
 */
import { SALES_UNSORTED_TITLE, salesStage } from "../sales-pipeline-steps.ts";
import { caseCountry, closureWords, leadCloseReason, source } from "../v3/wording.ts";

type Entry = Record<string, unknown>;

const record = (value: unknown): Entry | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Entry) : null;
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

// «closed» и «unsorted» — не этапы доски, их слова как на «Маркетинге»: «Закрыт» и «Неразобранное».
const STAGE_EXTRA: Readonly<Record<string, string>> = { closed: closureWords.lead.closed, unsorted: SALES_UNSORTED_TITLE };
const stageWord = (key: unknown): string => {
  const code = text(key);
  return (code && Object.hasOwn(STAGE_EXTRA, code) ? STAGE_EXTRA[code] : salesStage(code)) ?? "этап не распознан";
};
// «previous_crm» — не источник: лиды, перенесённые из прежней системы, их источник не переносился.
const sourceWord = (key: unknown): string =>
  text(key) === "previous_crm" ? "перенесены из прежней системы" : source(text(key)) ?? "источник не распознан";
const reasonWord = (key: string): string => leadCloseReason(key) ?? "причина не указана";

const labelled = (list: unknown, key: "stage" | "source", word: (value: unknown) => string): unknown =>
  Array.isArray(list)
    ? list.map((item) => {
      const row = record(item);
      return row ? { ...row, label: word(row[key]) } : item;
    })
    : list;

export function labelAgentFunnel(data: unknown): unknown {
  const input = record(data);
  if (!input) return data;
  const closed = record(input.closed);
  const openNow = record(input.open_now);
  const stuck = record(input.stuck);
  const reasons = record(closed?.by_reason);
  return {
    ...input,
    by_source: labelled(input.by_source, "source", sourceWord),
    by_stage: labelled(input.by_stage, "stage", stageWord),
    stage_entries: labelled(input.stage_entries, "stage", stageWord),
    ...(closed
      ? { closed: { ...closed, by_reason: reasons
        ? Object.entries(reasons).map(([reason, count]) => ({ label: reasonWord(reason), count }))
        : closed.by_reason } }
      : {}),
    ...(openNow
      ? { open_now: { ...openNow, by_stage: labelled(openNow.by_stage, "stage", stageWord),
        follow_up: labelled(openNow.follow_up, "stage", stageWord) } }
      : {}),
    ...(stuck
      ? { stuck: { ...stuck, by_stage: labelled(stuck.by_stage, "stage", stageWord),
        oldest: labelled(stuck.oldest, "stage", stageWord) } }
      : {}),
  };
}

/** Страна дела хранится кодом или словом («CN», «China») — в отчёт идёт слово, как на «Долгах студентов». */
export function labelAgentDebts(data: unknown): unknown {
  const input = record(data);
  if (!input || !Array.isArray(input.largest)) return data;
  return {
    ...input,
    largest: input.largest.map((item) => {
      const row = record(item);
      return row && typeof row.country === "string" ? { ...row, country: caseCountry(row.country) ?? row.country } : item;
    }),
  };
}
