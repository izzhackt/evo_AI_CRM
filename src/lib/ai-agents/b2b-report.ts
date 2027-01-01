/**
 * «B2B-партнёры» для агента «Директор»: база отдаёт строки списка «Партнёров» без имён, адресов и писем, а виды, этапы и
 * «Ждут вас» считает тот же разбор и то же правило, что экран (`parseB2bBoardFlags`, `b2bTodo`), с теми же словами. Форма
 * ответа не та — `null`: сырые строки агенту не отдаются.
 */
import {
  B2B_KINDS, B2B_KIND_LABELS, B2B_STAGES, B2B_STAGE_LABELS, B2B_TODOS, B2B_TODO_LABELS, b2bTodo, parseB2bBoardFlags,
  type B2bBoardFlags,
} from "../v3/b2b.ts";

type Entry = Record<string, unknown>;

const record = (value: unknown): Entry | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Entry) : null;

export function buildAgentB2bReport(data: unknown): Entry | null {
  const source = record(data);
  if (!source || !Array.isArray(source.rows) || !record(source.in_period) || !record(source.partnership_leads)) return null;
  const partners: B2bBoardFlags[] = [];
  for (const row of source.rows) {
    const flags = parseB2bBoardFlags(row);
    if (flags) partners.push(flags);
  }
  const todo = partners.map(b2bTodo);
  // «Отправить» у экрана — два шага (готовый и ждущий одобрения черновик), слово одно.
  const steps = [...new Set(B2B_TODOS.map((step) => B2B_TODO_LABELS[step]))];
  const byKind = B2B_KINDS.map((kind) => ({ label: B2B_KIND_LABELS[kind], count: partners.filter((p) => p.kind === kind).length }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
  return {
    ...Object.fromEntries(Object.entries(source).filter(([key]) => key !== "rows")),
    now: {
      partners: partners.length,
      do_not_contact: partners.filter((p) => p.doNotContact).length,
      by_stage: B2B_STAGES.map((stage) => ({ label: B2B_STAGE_LABELS[stage], count: partners.filter((p) => p.stage === stage).length })),
      by_kind: byKind,
      waiting_for_us: {
        total: todo.filter((step) => step !== null).length,
        by_step: steps.map((label) => ({ label, count: todo.filter((step) => step !== null && B2B_TODO_LABELS[step] === label).length })),
      },
    },
  };
}
