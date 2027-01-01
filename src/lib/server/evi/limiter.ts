import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Лимиты ответов Эви — в базе (миграция `*_platform_evi_answer_limits.sql`, номер временный): переживают перезапуск и
 * общие для всех копий приложения. Одна атомарная бронь на ответ. Зовёт только сервер (service_role), уже установивший
 * ученика по сессии: самому ученику функция не выдана, чтобы прямыми вызовами нельзя было занять дневной лимит без
 * ответов Эви. Числа: 40 ответов за 10 минут и 50 в сутки на ученика, 200 в сутки на весь Портал; сутки по Бишкеку.
 * Ключ Claude у Эви и у ИИ-агентов один (решение владельца 25.12.2026), поэтому общий потолок не даёт Эви выесть
 * месячный лимит, который нужен агентам. Это не учёт денег: жёсткий потолок — лимит организации в Claude Console.
 *
 * `window` — 40 за 10 минут; `day` — на сегодня кончились; `failed` — базу спросить не вышло, и тогда модель не зовём.
 */
export type EviSlot = "reserved" | "window" | "day" | "failed";

export type EviStudent = Readonly<{ organizationId: string; membershipId: string }>;

// В журнал — только код ошибки: ни текстов, ни идентификаторов ученика.
function failed(code: string): EviSlot {
  console.warn(JSON.stringify({ event: "evi_reservation_failed", code, service: "evo-crm" }));
  return "failed";
}

export async function reserveEviAnswer(
  server: () => SupabaseClient | Promise<SupabaseClient>,
  student: EviStudent,
): Promise<EviSlot> {
  try {
    const { data, error } = await (await server()).schema("platform")
      .rpc("reserve_evi_answer_v1", { p_organization_id: student.organizationId, p_membership_id: student.membershipId });
    if (error) return failed(typeof error.code === "string" && error.code !== "" ? error.code : "unknown");
    const answer = (typeof data === "object" && data !== null ? data : {}) as { reserved?: unknown; limit?: unknown };
    if (answer.reserved === true) return "reserved";
    return answer.limit === "window" || answer.limit === "day" ? answer.limit : failed("unexpected_reply");
  } catch {
    return failed("exception");
  }
}
