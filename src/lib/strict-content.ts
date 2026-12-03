/**
 * Строгий разбор файлов контента в репозитории (`src/content/**`): объект с
 * точным набором ключей и значение из списка. Общий у «Пути поступления»
 * (`portal/country-timeline.ts`) и шагов воронок (`admissions-pipeline-steps.ts`):
 * неверный файл бросает при импорте модуля, поэтому ломает сборку и тесты, а не
 * показывает неполные данные.
 *
 * Модуль клиент-безопасный: без server-only и Supabase (его берёт и `mobile/`
 * через `@web/...`).
 */

/** Куда сообщать о неверном месте файла; `fail` всегда бросает. */
export type StrictContentCtx = Readonly<{ file: string; fail: (path: string, reason: string) => never }>;

/** Объект ровно с этими ключами: нет обязательного или есть лишний — `fail`. */
export function strictRecord(
  ctx: StrictContentCtx,
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) ctx.fail(path, "not an object");
  const row = value as Record<string, unknown>;
  for (const key of required) if (!(key in row)) ctx.fail(path, `missing ${key}`);
  for (const key of Object.keys(row)) {
    if (!required.includes(key) && !optional.includes(key)) ctx.fail(path, `unknown key ${key}`);
  }
  return row;
}

/** Строка из списка `allowed`, иначе `fail`. */
export function strictOneOf<T extends string>(ctx: StrictContentCtx, value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) ctx.fail(path, `not one of ${allowed.join(", ")}`);
  return value as T;
}
