import { IntentPrefetchLink } from "@/components/IntentPrefetchLink";
import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { DialOptions } from "@/lib/v3/telephony-dial";
import { salesListAddress } from "@/lib/v3/today-sales";
import type { TodaySalesRead } from "@/lib/v3/today-sales-source";
import type { TodayLink, TodayNotice, TodayQueueSummary } from "@/lib/v3/today-queue";
import type { TodayBoard } from "@/lib/v3/today-team";
import type { TodayTaskLead } from "@/lib/v3/today-view";

import { QUEUE_QUIET_LINK } from "../queue/QueueStates";
import type { TaskRowPermissions } from "../tasks/TaskQueueRow";
import { TodayDashboard } from "./TodayDashboard";
import { TodaySalesListSlot, TodaySalesSlot, useSalesListFocusReturn } from "./TodaySalesSlot";
import { useTodayAddress } from "./useTodayAddress";

/**
 * Сбой и неполное чтение источника остаются на виду над числами: что не так и одна ссылка («Повторить» или
 * где посмотреть всё). Остальные источники видны как были.
 */
function Notices({ notices }: Readonly<{ notices: readonly TodayNotice[] }>) {
  const failed = notices.some((notice) => notice.kind === "error");
  return (
    <div role={failed ? "alert" : "status"} className="divide-y divide-border rounded-card border border-border bg-surface px-4" data-testid="today-notices">
      {notices.map((notice) => (
        <p key={notice.source} data-today-notice={notice.kind} data-today-source={notice.source} className="flex min-h-11 flex-wrap items-center gap-x-3 py-1 t-body-compact">
          <span className={notice.kind === "error" ? "text-danger" : "text-fg-2"}>{notice.text}</span>
          {notice.link ? <IntentPrefetchLink href={notice.link.href} className={QUEUE_QUIET_LINK}>{notice.link.label}</IntentPrefetchLink> : null}
        </p>
      ))}
    </div>
  );
}

/** Честная пустота на месте списка: что именно пусто и, на своей странице, одно подходящее действие. */
function Empty({ queue, action }: Readonly<{ queue: TodayQueueSummary; action: TodayLink | null }>) {
  const link = action ? <Button variant="outline" asChild><IntentPrefetchLink href={action.href}>{action.label}</IntentPrefetchLink></Button> : null;
  return (
    <div role="status" className="rounded-card border border-border bg-surface" data-testid="queue-empty">
      {!queue.applicable ? <EmptyState title="Для вашей роли здесь пока нет очереди." action={link} />
        : queue.complete ? <EmptyState title="На сегодня всё" action={link} />
          : <EmptyState title="В прочитанной части на сегодня ничего нет." />}
    </div>
  );
}

/**
 * «Сегодня»: числа групп и один список под ними. Страница одна для всех: сотрудник видит своё, руководитель и администратор — те же
 * списки своих людей вместе, а выбирают их вкладки в шапке (`TodayTabs`).
 */
export function TodayNext({ queue, board, nowIso, permissions, mainAction, dial = null, taskLeads = null, sales = null }: Readonly<{
  /** Своя очередь без строк: предупреждения источников и пустой день. Строки — в списках. */
  queue: TodayQueueSummary;
  board: TodayBoard;
  nowIso: string;
  permissions: TaskRowPermissions;
  /** Главное действие роли для пустого дня; null — у роли его нет. */
  mainAction: TodayLink | null;
  dial?: DialOptions | null;
  taskLeads?: Readonly<Record<string, TodayTaskLead>> | null;
  /** Лиды и конверсия отдела продаж (31.12.2026); null — смотрящий продажи не ведёт. */
  sales?: Promise<TodaySalesRead> | null;
}>) {
  const empty = <Empty queue={queue} action={board.departments.length ? null : mainAction} />;
  const address = useTodayAddress();
  const list = sales ? salesListAddress(address) : null;
  useSalesListFocusReturn(list);
  return (
    <>
      {sales && list ? <TodaySalesListSlot board={board} read={sales} list={list} /> : null}
      {/* Открытый список лидов стоит на месте страницы. Она только скрыта: период, завершённые задачи и прокрутка вернутся как были. */}
      <div className={list ? "hidden" : "contents"}>
        {queue.notices.length ? <Notices notices={queue.notices} /> : null}
        {sales ? <TodaySalesSlot board={board} read={sales} /> : null}
        {queue.applicable ? <TodayDashboard board={board} today={queue.today} nowIso={nowIso} permissions={permissions} dial={dial} taskLeads={taskLeads} empty={empty} /> : empty}
      </div>
    </>
  );
}
