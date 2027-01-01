import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { isStaffPreview, staffHasPermission } from "@/lib/platform-access";

import { ServerReleaseMark } from "@/components/ServerReleaseMark";
import { AppShell } from "@/components/staff/AppShell";
import { PhoneProvider } from "@/components/staff/phone/PhoneProvider";
import { PhoneWindow } from "@/components/staff/phone/PhoneWindow";
import { ViewOnlyNotice } from "@/components/staff/view-as/ViewOnlyNotice";
import { ViewOnlyProvider } from "@/components/staff/view-as/view-only";
import { MENU_COLLAPSED_COOKIE } from "@/lib/v3/shell-tabs";
import { requirePlatformStaffActor } from "@/lib/platform-guards";
import { readReleaseMetadata } from "@/lib/release-metadata";
import { readViewAsMenu } from "@/lib/server/view-as-menu";
import { readOpenAccountDeletionCount } from "@/lib/v3/account-deletion-source";
import { readPhoneState } from "@/lib/v3/phone-source";
import { readB2bAccess } from "@/lib/v3/b2b-source";
import { readFinanceSectionAccess } from "@/lib/v3/report-links-source";
import { readStaffNotificationsForActor } from "@/lib/v3/staff-notification-source";

import "./staff.css";
import "./ai-agent.css";
import "./reports-overview.css";

/**
 * Один вид вкладки браузера для всего staff CRM: «<Раздел> — EVO CRM».
 * Страница задаёт только название раздела — подпись подсвеченного пункта
 * меню. Next.js применяет `template` к дочерним сегментам этой группы вместо
 * шаблона корневого layout; `absolute` — вкладка экрана без своего названия
 * (`default` прошёл бы через корневой шаблон «… | EVO Admissions CRM»).
 */
export const metadata: Metadata = {
  title: { absolute: "EVO CRM", template: "%s — EVO CRM" },
};

/**
 * Оболочка V3.
 *
 * Токены переопределяются здесь, а не в компонентах: части написаны на именах
 * `--surface`, `--text`, `--accent`, поэтому смена мира — это смена значений в
 * одном месте, а не правка каждого экрана. `data-surface="staff"` — корень
 * staff CRM: облик сотрудников (`.v3-world[data-surface="staff"]` в staff.css,
 * Э1.5) действует только под ним. Кабинет студента тоже рисует экраны в
 * `.v3-world`, но без этого атрибута, и живёт базовыми значениями.
 *
 * Навигация тоже здесь: части перестали быть каталогом и стали одним
 * интерфейсом, а значит разделы должны быть на месте на каждом экране.
 */
export default async function V3Layout({ children }: { children: ReactNode }) {
  const actor = await requirePlatformStaffActor();
  const release = readReleaseMetadata();
  // Свёрнутое меню — выбор сотрудника, одинаковый на всех страницах (cookie ставит кнопка «Свернуть меню»).
  const menuCollapsed = (await cookies()).get(MENU_COLLAPSED_COOKIE)?.value === "rail";
  // Уведомления, счётчик запросов на удаление и пункт «Финансы» читаются вместе; счётчик есть только у Admin и без
  // просмотра роли (иначе `null`), любой сбой чтения — «нет счётчика», а не ошибка страницы. «Финансы» — точная
  // проверка права на всю организацию (план внешних отчётов §6.2): просмотр роли, настоящий Admin и сотрудник без
  // finance.read.full решаются без чтения, держатель права — одним лёгким чтением; ошибка — пункта нет.
  const [notifications, deletionRequests, financeSection, viewAs, phone, partnersSection] = await Promise.all([
    !isStaffPreview(actor) ? readStaffNotificationsForActor(actor).catch(() => null) : Promise.resolve(null),
    readOpenAccountDeletionCount(actor),
    readFinanceSectionAccess(actor).catch(() => false),
    readViewAsMenu(actor),
    // Телефон сотрудника (29.12.2026): null — флаг выключен, нет права, просмотр роли или «Смотреть как».
    readPhoneState(actor),
    // «Партнёры» в меню: администратор без чтения, продавец — одним лёгким вопросом базе (роль Sales Manager).
    readB2bAccess(actor),
  ]);

  return (
    <PhoneProvider initial={phone} canCreateLead={staffHasPermission(actor, "lead.sales.workflow.manage")} ownMembershipId={actor.membershipId}>
    <div className="v3-world" data-surface="staff" data-ui="next">
      <ViewOnlyProvider value={Boolean(actor.viewOnly)}>
        <AppShell actor={actor} initialNotifications={notifications} deletionRequests={deletionRequests} financeSection={financeSection} partnersSection={partnersSection} menuCollapsed={menuCollapsed} viewAs={viewAs}>
          {children}
        </AppShell>
      </ViewOnlyProvider>
      <PhoneWindow />
      {actor.viewOnly ? <ViewOnlyNotice /> : null}
      <ServerReleaseMark release={release.status === "available" ? release.revision : null} />
    </div>
    </PhoneProvider>
  );
}
