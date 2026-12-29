import { SkeletonBlock } from "@/components/ui";
import { PageShell } from "@/components/kit";
import { QueueSkeleton } from "@/components/staff/queue/QueueStates";

/** Загрузка «Задач»: ряд стопок и белая панель строк — на тех же местах, куда встанут настоящие. */
export default function TasksLoading() {
  return (
    <PageShell title="Задачи" look="soft">
      <SkeletonBlock className="h-48 rounded-2xl" />
      <div className="v3-soft-card p-5"><QueueSkeleton head={false} /></div>
    </PageShell>
  );
}
