// «Ведёт продажи» живёт в двух слоях: `platform_private.staff_works_sales` (миграция 492) закрывает общую очередь чатов и
// «Помощника в чате ОП» в базе, `staffWorksSales` — меню, адреса и окна в приложении. Разойдутся — меню покажет раздел, который
// база не отдаёт, или спрячет открытый. Тест сверяет права правила (правило владельца «Один источник правды»). Поведение — в базе:
// supabase/tests/platform_curator_own_scope.sql; в приложении — tests/platform-whatsapp-team-inbox.test.mjs.
//
//   node --conditions=react-server --experimental-strip-types --test tests/curator-own-scope-sql.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { SALES_WORK_PERMISSIONS } from "../src/lib/platform-access.ts";

const migrations = new URL("../supabase/migrations/", import.meta.url);

test("who works in sales: the database and the app read the same permission keys", () => {
  // Действует последнее определение функции: будущая миграция, которая её заменит, попадёт под ту же проверку.
  const definition = /CREATE (?:OR REPLACE )?FUNCTION platform_private\.staff_works_sales\([\s\S]*?\n\$\$;/gu;
  const latest = readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()
    .flatMap((file) => readFileSync(new URL(file, migrations), "utf8").match(definition) ?? []).at(-1);
  assert.ok(latest, "platform_private.staff_works_sales");
  const keys = [...latest.matchAll(/staff_has_permission\([^,]+, [^,]+, '([^']+)'\)/gu)].map((match) => match[1]);
  assert.deepEqual(keys.sort(), [...SALES_WORK_PERMISSIONS].sort());
});
