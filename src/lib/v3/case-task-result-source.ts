import "server-only";

import type { ProfileEvent } from "@/components/staff/profile/types";
import { staffHasPermission } from "@/lib/platform-access";
import type { ActivePlatformActor } from "@/lib/platform-auth";
import type { PlatformAdmissionsWorkspaceRpcClient } from "@/lib/platform-admissions-workspace";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Результат выполненной задачи по студенту (`staff_case_task_result_v1`) — для панели задачи и «Истории» дела. Кто вправе
 * читать, решает база — та же проверка, что у самой задачи. Читаем терпимо: лишние ключи не мешают; без текста результата
 * показывать нечего.
 */

export type CaseTaskResult = Readonly<{ note: string; author: string; completedAt: string }>;

/**
 * Функции ещё нет в базе: приложение выложено раньше миграции. Это не сбой — задача по студенту выглядит как раньше,
 * без результата и без «Вернуть» (прежний триггер переписал бы срок нынешнего шага дела).
 */
const MISSING_FUNCTION: ReadonlySet<unknown> = new Set(["PGRST202", "42883"]);

/** Все завершения с результатом, новые первыми: последнее и прежние (`earlier`: «Вернуть» и снова «Готово»). */
export function parseCaseTaskCompletions(value: unknown): readonly CaseTaskResult[] {
  if (value === null || value === undefined) return [];
  const latest = parseCaseTaskResult(value);
  const earlier = (value as { earlier?: unknown }).earlier;
  return [latest, ...(Array.isArray(earlier) ? earlier.map(parseCaseTaskResult) : [])].filter((one) => one !== null);
}

/** `null` — результата нет; неузнаваемый ответ — ошибка, а не «нет результата». */
export function parseCaseTaskResult(value: unknown): CaseTaskResult | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Case task result is unavailable.");
  const { result, completed_by: author, completed_at: at } = value as Record<string, unknown>;
  if (result === null || (typeof result === "string" && !result.trim())) return null;
  if (typeof result !== "string" || typeof at !== "string" || !Number.isFinite(Date.parse(at))) throw new Error("Case task result is unavailable.");
  return { note: result, author: typeof author === "string" && author.trim() ? author : "Сотрудник", completedAt: new Date(at).toISOString() };
}

/** Ответ базы как есть; `"unsupported"` — база этого ещё не умеет (`MISSING_FUNCTION`). */
async function callCaseTaskResult(
  actor: ActivePlatformActor, studentCaseId: string, caseTaskId: string, client?: PlatformAdmissionsWorkspaceRpcClient,
): Promise<{ data: unknown } | "unsupported"> {
  const supabase = client ?? await createSupabaseServerClient() as unknown as PlatformAdmissionsWorkspaceRpcClient;
  const { data, error } = await supabase.schema("platform").rpc("staff_case_task_result_v1", {
    p_organization_id: actor.organizationId, p_student_case_id: studentCaseId, p_case_task_id: caseTaskId,
  }, { get: true });
  if (error && MISSING_FUNCTION.has((error as { code?: unknown }).code)) return "unsupported";
  if (error) throw new Error("Case task result is unavailable.");
  return { data };
}

/** Последнее завершение — для панели задачи и списка выполненных. */
export async function readCaseTaskResult(
  actor: ActivePlatformActor, studentCaseId: string, caseTaskId: string, client?: PlatformAdmissionsWorkspaceRpcClient,
): Promise<CaseTaskResult | null | "unsupported"> {
  const answer = await callCaseTaskResult(actor, studentCaseId, caseTaskId, client);
  return answer === "unsupported" ? answer : parseCaseTaskResult(answer.data);
}

/**
 * Результаты для «Истории» дела: id события журнала о завершении задачи → её результат. Читаем тем же чтением, что панель,
 * поэтому текст видит только тот, кому открыта сама задача; отказ, сбой и прежняя база — строка остаётся без результата.
 * Каждое завершение задачи (и после «Вернуть») подписывает событие того же времени.
 */
export async function readCaseHistoryResults(
  actor: ActivePlatformActor, studentCaseId: string,
  events: readonly Pick<ProfileEvent, "id" | "transition" | "targetId" | "changedFields" | "occurredAt">[],
  client?: PlatformAdmissionsWorkspaceRpcClient,
): Promise<ReadonlyMap<string, CaseTaskResult>> {
  const changes = staffHasPermission(actor, "task.manage")
    ? events.filter((event) => event.transition === "task.change" && event.targetId && event.occurredAt && event.changedFields?.includes("status"))
    : [];
  const results = new Map<string, CaseTaskResult>();
  await Promise.all([...new Set(changes.map((event) => event.targetId!))].map(async (taskId) => {
    const completions = await callCaseTaskResult(actor, studentCaseId, taskId, client)
      .then((answer) => (answer === "unsupported" ? [] : parseCaseTaskCompletions(answer.data))).catch(() => []);
    for (const result of completions) {
      const done = changes.find((event) => event.targetId === taskId && Date.parse(event.occurredAt!) === Date.parse(result.completedAt));
      if (done) results.set(done.id, result);
    }
  }));
  return results;
}
