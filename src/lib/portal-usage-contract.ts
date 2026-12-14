/**
 * Заходы на портал для «Главного» «Отчётов» (миграция 410, `platform.portal_usage_report_v1`): только числа, без имён. Чтение терпимое (правило владельца
 * 04.12.2026): новые лишние ключи ответа пропускаются, а нужные ключи обязаны быть числами (ответ другой формы — ошибка, а не нули). Разбор
 * сверяет суммы: открытые + закрытые + не открытые = все дела; входившие за 7 дней входили и за 30; ни разу не
 * входивший не входил и за 30. Откуда студент входит (сайт или приложение), база не различает, поэтому такого поля нет.
 */
export type PortalUsage = Readonly<{
  cases: Readonly<{ total: number; open: number; closed: number; none: number; neverSignedIn: number; signedIn7d: number; signedIn30d: number }>;
  registrations: Readonly<{ pending: number; submitted30d: number }>;
  /** Где студент принял условия (одно действие при первом входе, не вход). */
  termsAcceptedIn: Readonly<{ web: number; ios: number; android: number }>;
}>;
export type PortalUsageRead =
  | Readonly<{ status: "available"; usage: PortalUsage }>
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "unavailable" }>;

function fail(): never { throw new Error("Portal usage is unavailable."); }
/** Объект с нужными ключами; лишние ключи пропускаются (новое поле базы не ломает выпущенный экран). */
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const record = value as Record<string, unknown>;
  if (keys.some((key) => !(key in record))) fail();
  return record;
}
const count = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fail();

export function parsePortalUsage(raw: unknown, organizationId: string): PortalUsage {
  const r = exact(raw, ["schema_version", "organization_id", "cases", "registrations", "terms_accepted_in"]);
  if (r.schema_version !== 1 || r.organization_id !== organizationId) fail();
  const c = exact(r.cases, ["total", "open", "closed", "none", "never_signed_in", "signed_in_7d", "signed_in_30d"]);
  const g = exact(r.registrations, ["pending", "submitted_30d"]);
  const t = exact(r.terms_accepted_in, ["web", "ios", "android"]);
  const cases = { total: count(c.total), open: count(c.open), closed: count(c.closed), none: count(c.none),
    neverSignedIn: count(c.never_signed_in), signedIn7d: count(c.signed_in_7d), signedIn30d: count(c.signed_in_30d) };
  if (cases.open + cases.closed + cases.none !== cases.total) fail();
  if (cases.signedIn7d > cases.signedIn30d || cases.neverSignedIn + cases.signedIn30d > cases.open) fail();
  const registrations = { pending: count(g.pending), submitted30d: count(g.submitted_30d) };
  return Object.freeze({ cases: Object.freeze(cases), registrations: Object.freeze(registrations),
    termsAcceptedIn: Object.freeze({ web: count(t.web), ios: count(t.ios), android: count(t.android) }) });
}
