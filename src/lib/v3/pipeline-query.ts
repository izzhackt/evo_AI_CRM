/** Фильтры «Воронки продаж», которые отбирает сервер (этапы — отдельно, `pipeline-stage-ticks.ts`: их доска отбирает на месте). */
export type PipelineQuery = Readonly<{
  q: string | null;
  due: "overdue" | "today" | "unscheduled" | "all";
  assignment: "unassigned" | "mine" | "all";
  owner: string | null;
  handed: "latest" | "all";
}>;

/** Выбрано что-то, кроме этапов: поиск, срок или ответственный. */
export const pipelineNarrowed = (query: PipelineQuery): boolean =>
  query.q !== null || query.due !== "all" || query.assignment !== "all" || query.owner !== null;

/** Адрес доски с этими фильтрами. Имена параметров — контракт адресной строки: на них ссылаются другие экраны. */
export function pipelineHref(query: PipelineQuery, stage: string | null): string {
  const params = new URLSearchParams();
  if (query.q !== null) params.set("q", query.q);
  if (stage !== null) params.set("stage", stage);
  if (query.due !== "all") params.set("due", query.due);
  if (query.assignment !== "all") params.set("assignment", query.assignment);
  if (query.owner !== null) params.set("owner", query.owner);
  if (query.handed === "all") params.set("handed", "all");
  const search = params.toString();
  return search ? `/pipeline?${search}` : "/pipeline";
}
