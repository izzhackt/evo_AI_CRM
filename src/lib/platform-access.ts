import { fixedRoleCan, fixedRoleCanAccessRoute, type FixedRoleCapability, type FixedRoleRoute } from "./fixed-role-policy.ts";
import type { ActivePlatformActor, PlatformActor } from "./platform-auth.ts";

export type StaffCapability = FixedRoleCapability | "sales.report.read" | "finance.read" | "finance.write" | "catalog.read" | "knowledge.read" | "tasks.read" | "tasks.write" | "chat.read";
const CAPABILITY_PERMISSIONS: Record<StaffCapability, readonly string[]> = {
  "dashboard.read": ["lead.read", "case.read.full", "case.read.summary", "profile.read.full"],
  "sales.read": ["lead.read"],
  "sales.report.read": ["sales.register.read"],
  "sales.write": ["lead.sales.workflow.manage", "lead.sales.owner.assign", "sales.register.manage"],
  "admissions.read": ["case.read.full", "profile.read.full"],
  "admissions.write": ["case.route.manage", "case.lifecycle.change", "case.update.append", "case.curator.assign", "profile.manage", "application.manage", "visa.manage", "task.manage"],
  "documents.read": ["document.read.full", "document.read.sales", "document.download", "knowledge.read.approved"],
  "documents.write": ["document.manage", "document.upload", "document.review", "knowledge.manage"],
  "messaging.read": ["communication.read.full"],
  "messaging.send": ["communication.manual.send"],
  "team.read": ["staff.task.read", "staff.task.create", "team.chat.general", "team.chat.sales", "team.chat.admissions"],
  "admin.preview": [],
  "finance.read": ["finance.read.full", "finance.read.summary"],
  "finance.write": ["finance.manage", "finance.event.confirm", "finance.stop.create", "finance.stop.manage"],
  "catalog.read": ["catalog.read"],
  "knowledge.read": ["knowledge.read.approved", "company.file.read"],
  "tasks.read": ["staff.task.read", "staff.task.create", "task.create", "task.manage"],
  "tasks.write": ["staff.task.create", "staff.task.edit", "staff.task.complete"],
  "chat.read": ["team.chat.general", "team.chat.sales", "team.chat.admissions"],
};

/** A section hint only. Never proves the permission/scope pair for an object. */
export function staffHasPermission(actor: PlatformActor, permission: string): boolean {
  return actor.systemRole === "admin" || actor.permissionKeys.includes(permission);
}
export function staffCan(actor: PlatformActor, capability: StaffCapability): boolean {
  return actor.systemRole === "admin" || CAPABILITY_PERMISSIONS[capability].some((key) => actor.permissionKeys.includes(key));
}
export function isStaffPreview(actor: Pick<ActivePlatformActor, "systemRole" | "presentationRole">): boolean {
  return actor.systemRole === "admin" && actor.presentationRole !== null;
}
export function staffPresentationCan(actor: ActivePlatformActor, capability: FixedRoleCapability): boolean {
  return isStaffPreview(actor) && actor.presentationRole !== null
    ? fixedRoleCan(actor.presentationRole, capability) : staffCan(actor, capability);
}
/**
 * Ведёт продажи — лиды или отчёт продаж (решения владельца 26.09.2026 «D» и 28.12.2026). `lead.read` не признак: он есть и у куратора, ради
 * лида его студента. Этим правилом закрыто общее отдела продаж: раздел «Продажи», воронка, чужие чаты, «Помощник в чате ОП». В базе то же
 * правило держит `platform_private.staff_works_sales` (492), права сверяет `tests/curator-own-scope-sql.test.mjs`. Просмотр роли — по её `sales.read`.
 */
export const SALES_WORK_PERMISSIONS: readonly string[] = ["lead.sales.workflow.manage", "sales.register.read"];
export function staffWorksSales(actor: ActivePlatformActor): boolean {
  return isStaffPreview(actor)
    ? staffPresentationCan(actor, "sales.read")
    : SALES_WORK_PERMISSIONS.some((permission) => staffHasPermission(actor, permission));
}
/**
 * Вкладки страницы «Финансы» (решения владельца 06.11.2026). «Финансовый отчёт» и «Долги студентов» — подсказка права
 * `finance.read.full` (область «вся организация» проверяет база при чтении); «Отчёт продаж» — тем, кто читает записи отчёта
 * (`sales.register.read`) и админу. Просмотр роли не видит ни одной: страница отвечает «Нет доступа». Это подсказки
 * показа; что именно прочитать и записать, решает база.
 */
export function staffCanFinanceTabHint(actor: ActivePlatformActor): boolean {
  return !isStaffPreview(actor) && staffHasPermission(actor, "finance.read.full");
}
export function staffCanSalesTab(actor: ActivePlatformActor): boolean {
  // Та же проверка, что у `SalesTabView` (`sales.report.read`, админ проходит): вкладка без чтения записей была бы тупиком. Не `lead.read`
  // и не `finance.read.full`: бухгалтер без права на записи видит только финансовые вкладки, поступление «Финансы» не получает (решение владельца 06.11.2026).
  return !isStaffPreview(actor) && staffCan(actor, "sales.report.read");
}
/**
 * Вкладка «Расходы» (журнал расходов компании): «Расходы компании: вносить и отменять» или «Полный просмотр финансов»; админ —
 * тоже. Область «вся организация» и запись проверяет база; просмотр роли не видит.
 */
export function staffCanExpensesTab(actor: ActivePlatformActor): boolean {
  return !isStaffPreview(actor) && (staffHasPermission(actor, "finance.read.full") || staffHasPermission(actor, "finance.expenses.manage"));
}
/** Вкладка «Отделы» страницы «Отчёты» (08.12.2026): только настоящий системный администратор, не просмотр роли; проверку повторяет база (миграция 411). */
export function staffCanDepartmentsTab(actor: Pick<ActivePlatformActor, "systemRole" | "presentationRole">): boolean {
  return actor.systemRole === "admin" && !isStaffPreview(actor);
}
export function staffCanAccessRoute(actor: ActivePlatformActor, route: FixedRoleRoute): boolean {
  // «Финансы» (решение владельца 26.10.2026 «Админы + бухгалтер»): настоящий Admin без просмотра роли или держатель
  // finance.read.full. Это подсказка раздела: область «вся организация» проверяет база (RPC отчёта) и сборка меню
  // (`readFinanceSectionAccess` в layout). Просмотр роли отказан первой же строкой, как у «Маркетинга».
  if (route === "/finance") return staffCanExpensesTab(actor) || staffCanSalesTab(actor);
  // «Заявки» — тоже только настоящий администратор (решение владельца 28.12.2026: «чисто чтобы admin мог это видеть»). Права на сами
  // лиды это не меняет: продажи работают с ними на воронке, в «Неразобранном» и в Inbox.
  // «Партнёры» открыты ещё и руководителю отдела продаж, но роль Sales Manager знает только база: для этой страницы и пункта
  // меню решает `readB2bAccess` (`src/lib/v3/b2b-source.ts`), а не эта функция.
  if (route === "/requests" || route === "/knowledge" || route === "/marketing" || route === "/partners" || route === "/ui-kit") return actor.systemRole === "admin" && !isStaffPreview(actor);
  if (isStaffPreview(actor) && actor.presentationRole !== null) return fixedRoleCanAccessRoute(actor.presentationRole, route);
  // «Быстрые ответы» (26.12.2026): то же право, что проверяет база (миграция 461); администратор проходит.
  if (route === "/quick-replies") return staffHasPermission(actor, "lead.sales.workflow.manage");
  if (route === "/documents") return staffHasPermission(actor, "document.read.full") || staffHasPermission(actor, "company.file.read");
  // «ИИ-агенты»: право ai.agent.use есть у всех сотрудников через роли «… — общие разделы» (268), каких агентов видит сотрудник, решает база.
  // «Помощник в чате ОП» — помощник отдела продаж: ещё и работа с продажами (28.12.2026). И то и другое проверяет база (421, 492).
  if (route === "/ai-agents") return staffHasPermission(actor, "ai.agent.use");
  if (route === "/ai-agent") return staffHasPermission(actor, "ai.agent.use") && staffWorksSales(actor);
  // Воронка продаж — тем, кто ведёт продажи: одного `lead.read` мало, он есть и у куратора (28.12.2026).
  if (route === "/pipeline") return staffCan(actor, "sales.read") && staffWorksSales(actor);
  // «Настройки → Телефония» (план телефонии §11, §12; срез T4b): администратор,
  // как и раньше, и держатель telephony.manage («Телефония — руководитель»). Этому
  // сотруднику страница показывает один раздел — «Телефония»; остальные разделы
  // настроек, их чтения и действия по-прежнему только у администратора.
  if (route === "/settings") return staffCan(actor, "admin.preview") || staffHasPermission(actor, "telephony.manage");
  if (route === "/calendar") return staffCan(actor, "admissions.read") || staffHasPermission(actor, "task.manage") || staffHasPermission(actor, "staff.task.read");
  if (route === "/tasks") return staffHasPermission(actor, "staff.task.read") || staffHasPermission(actor, "staff.task.create")
    || staffHasPermission(actor, "task.manage")
    || (staffCan(actor, "admissions.read") && staffHasPermission(actor, "task.create"));
  const routeCapabilities: Record<FixedRoleRoute, readonly StaffCapability[]> = {
    "/main": ["sales.read", "sales.report.read", "finance.read", "admissions.read"],
    "/requests": ["admin.preview"],
    "/pipeline": ["sales.read"],
    "/admissions-pipeline": ["admissions.read"],
    "/inbox": ["messaging.read"],
    "/quick-replies": ["sales.write"],
    "/profile": ["dashboard.read"],
    "/calendar": ["admissions.read"],
    "/tasks": ["tasks.read"],
    "/team-chat": ["chat.read"],
    "/messages": ["admissions.read"],
    "/universities": ["catalog.read"],
    "/knowledge": ["knowledge.read", "documents.read"],
    "/marketing": ["admin.preview"],
    "/partners": ["admin.preview"],
    "/finance": ["admin.preview"],
    "/ui-kit": ["admin.preview"],
    "/ai-agent": ["admin.preview"],
    "/ai-agents": ["admin.preview"],
    "/documents": ["documents.read"],
    "/settings": ["admin.preview"],
  };
  return routeCapabilities[route].some((capability) => staffCan(actor, capability));
}
export function staffHomeRoute(actor: ActivePlatformActor): FixedRoleRoute | "/access-denied" {
  const routes: readonly FixedRoleRoute[] = ["/main", "/calendar", "/tasks", "/team-chat", "/inbox", "/profile", "/universities", "/documents", "/knowledge"];
  return routes.find((route) => staffCanAccessRoute(actor, route)) ?? "/access-denied";
}
