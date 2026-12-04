// Миграция 401 (05.12.2026) добавляет шаги досок Европы (`scholarship`, `ddv`, `insurance`) заменой фрагментов в телах
// функций (pg_temp.a401_replace). Тесты расхождения читают исходные миграции (187, 241, 251, 281, 287, 382, 386), поэтому
// применяют к их тексту те же замены, что база применила к живым функциям.
import { readFileSync } from "node:fs";

const SQL_401 = readFileSync(new URL("../../supabase/migrations/401_platform_admissions_europe_stage_keys.sql", import.meta.url), "utf8");

/** Пары «было → стало» миграции 401, без повторов (одна замена у v1 и v2, у очереди и счётчиков). */
export const STAGE_KEY_REPLACEMENTS_401 = Object.freeze([...new Map(
  [...SQL_401.matchAll(/a401_replace\('[^']+',\s*\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/gu)]
    .map(([, from, to]) => [from, to]),
)].map(([from, to]) => Object.freeze({ from, to })));

/** Текст исходной миграции после замен 401: так её списки шагов выглядят в живой базе. */
export function widenedBy401(text) {
  return STAGE_KEY_REPLACEMENTS_401.reduce((body, { from, to }) => body.replaceAll(from, to), text);
}

/** Ключи шагов в CHECK миграции 401 — правило базы. */
export const CHECK_STAGE_KEYS_401 = Object.freeze([
  ...(SQL_401.match(/ADD CONSTRAINT student_cases_pipeline_stage_check CHECK \(pipeline_stage IN \(([\s\S]*?)\)\)/u)?.[1] ?? "")
    .matchAll(/'([a-z_]+)'/gu),
].map(([, key]) => key));
