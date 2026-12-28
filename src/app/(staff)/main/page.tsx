import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SalesTabView } from "@/components/staff/sales-next/SalesTabView";
import { TodayNextLazy } from "@/components/staff/today-next/TodayNextLazy";
import { isStaffPreview, staffCan, staffCanSalesTab, staffHasPermission, staffPresentationCan } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { salesReportRedirectHref } from "@/lib/sales-register-navigation";
import { v3SectionTitle } from "@/lib/v3/navigation";
import { TODAY_WINDOW, todayQueueSummary } from "@/lib/v3/today-queue";
import { readDialOptions } from "@/lib/v3/telephony-dial-source";
import { prefetchTodayTaskLeads, readTodayTaskLeads, type TodayTaskLeadPrefetch } from "@/lib/v3/telephony-task-leads-source";
import { readTodayQueue, todayLinks } from "@/lib/v3/today-source";
import { buildTodayBoard } from "@/lib/v3/today-team";
import { todayItemsByView } from "@/lib/v3/today-view";
import { dayInOrganizationTimezone } from "@/lib/platform-task-deadline";

export const dynamic = "force-dynamic";

/** Вкладка называет подсвеченный пункт меню: «Сегодня» или «Отчёт продаж». */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  return { title: v3SectionTitle("/main", await searchParams) };
}

type MainQuery = Readonly<Record<string, string | undefined>>;

/**
 * `/main` — «Сегодня» (Э3, 26.09.2026): стартовая страница каждой роли с
 * одной очередью того, что пора сделать. Графики, период и воронка — в
 * разделе «Динамика по дням» «Отчёта продаж» (`/finance?tab=sales` для читателей записей, у роли без записей — `/main?view=sales`). Роль, которая
 * читает лиды, но не записи отчёта (Admissions по миграции 173: `lead.read`
 * без `sales.register.read`), видела их на прежней Главной — у неё «Отчёт
 * продаж» состоит из одного этого раздела.
 */
export default async function MainPart({
  searchParams,
}: {
  searchParams: Promise<MainQuery>;
}) {
  const actor = await requireV3PageActor("/main");
  const query = await searchParams;
  const canReadSales = staffPresentationCan(actor, "sales.read");
  const canReadReport = isStaffPreview(actor) ? canReadSales : staffCan(actor, "sales.report.read");

  // «Отчёт продаж» переехал во вкладку «Финансов» (решение владельца 06.11.2026): прежний адрес ведёт туда с теми же параметрами.
  // Роль без права на записи отчёта (поступление с `lead.read`) во «Финансы» не идёт: её «Динамика по дням» и «Звонки» остались здесь.
  if (query.view === "sales" && staffCanSalesTab(actor)) redirect(salesReportRedirectHref(query));
  if (query.view === "sales" && canReadSales) return <SalesTabView actor={actor} query={query} home="today" />;

  const now = new Date();
  const today = dayInOrganizationTimezone(now);
  // «Позвонить» (Телефония, T7) читается рядом с очередью: сбой или выключенный набор — просто без кнопок.
  // Набор открыт администратору — значит, вкладка «Звонки» в «Заявках» точно читается: звонок с неизвестного номера открывает её.
  // Это лишь часть случаев: вкладке хватает включённого интерфейса телефонии, а набору ещё нужны право звонить и отсутствие паузы,
  // поэтому без набора и у остальных ролей («Заявки» с 28.12.2026 видит только администратор) звонок открывается карточкой лида.
  const dialRead = readDialOptions(actor);
  // Лиды задач-перезвонов читаются одним запросом и стартуют, как только прочитан источник задач, а не после всей очереди:
  // остальные источники (доска продаж) идут дольше и это чтение не задерживают.
  const early: { taskLeads: TodayTaskLeadPrefetch | null } = { taskLeads: null };
  const [read, dial] = await Promise.all([
    readTodayQueue(actor, {
      now,
      callsTab: dialRead.then((options) => options.status === "ready"),
      onSourceRead: (source) => {
        if (source.source === "tasks" && (source.state === "complete" || source.state === "partial")) early.taskLeads = prefetchTodayTaskLeads(actor, source.items, today);
      },
    }),
    dialRead,
  ]);
  // «Сегодня» по роли (06.11.2026): куратор без продаж видит своих студентов. По людям (27.12.2026): руководителю и администратору —
  // те же списки, что у самих сотрудников отдела, вместе и по одному.
  const { queue, board } = buildTodayBoard(read, now);
  // Задача «Перезвонить клиенту» несёт лид: строка называет клиента и его этап. Нет права на лид — строка остаётся без клиента.
  const refs = await readTodayTaskLeads(actor, todayItemsByView(board, today, TODAY_WINDOW), early.taskLeads);
  const taskLeads = Object.fromEntries(Object.entries(refs).map(([key, lead]) => [key, { ...lead, stage: read.stages.get(lead.leadId) ?? null }]));
  const preview = isStaffPreview(actor);
  const { mainAction } = todayLinks(actor, read.access, { canReadReport });
  const permissions = {
    actorMembershipId: actor.membershipId,
    admin: actor.systemRole === "admin" && !preview,
    preview,
    staffComplete: staffHasPermission(actor, "staff.task.complete"),
    staffEdit: staffHasPermission(actor, "staff.task.edit"),
    caseManage: staffHasPermission(actor, "task.manage"),
    caseAssign: staffHasPermission(actor, "task.assign"),
  };

  // «Новый вид» (единственный вид, #1327): числа и один список под ними.
  return <TodayNextLazy queue={todayQueueSummary(queue)} board={board} nowIso={now.toISOString()} mainAction={mainAction} dial={dial} taskLeads={taskLeads} permissions={permissions} />;
}
