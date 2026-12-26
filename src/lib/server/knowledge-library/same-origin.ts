import "server-only";

import { PRODUCTION_STAFF_ORIGIN } from "../../platform-public-origin.ts";

/** Запись по cookie принимается только со страницы CRM: общая проверка маршрутов «Базы знаний» и «Быстрых ответов». */
export function isStaffOrigin(request: Request): boolean {
  const expected = process.env.NODE_ENV === "production" ? PRODUCTION_STAFF_ORIGIN : new URL(request.url).origin;
  return request.headers.get("origin") === expected;
}
