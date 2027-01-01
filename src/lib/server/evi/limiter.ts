import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Лимиты ответов Эви — в базе (миграция `*_platform_evi_answer_limits.sql`, номер временный): переживают перезапуск и
 * общие для всех копий приложения. Одна атомарная бронь на ответ, правами самого ученика: ни организацию, ни ученика
 * клиент не передаёт. Числа: 40 ответов за 10 минут и 50 в сутки на ученика, 200 в сутки на весь Портал; сутки по
 * Бишкеку. Ключ Claude у Эви и у ИИ-агентов один (решение владельца 25.12.2026), поэтому общий потолок не даёт Эви
 * выесть месячный лимит, который нужен агентам. Это не учёт денег: жёсткий потолок — лимит организации в Claude Console.
 *
 * `window` — 40 за 10 минут; `day` — на сегодня кончились; `failed` — базу спросить не вышло, и тогда модель не зовём.
 */
export type EviSlot = "reserved" | "window" | "day" | "failed";

export async function reserveEviAnswer(client: SupabaseClient): Promise<EviSlot> {
  try {
    const { data, error } = await client.schema("platform").rpc("reserve_evi_answer_v1");
    if (error || typeof data !== "object" || data === null) return "failed";
    const answer = data as { reserved?: unknown; limit?: unknown };
    if (answer.reserved === true) return "reserved";
    return answer.limit === "window" || answer.limit === "day" ? answer.limit : "failed";
  } catch {
    return "failed";
  }
}
