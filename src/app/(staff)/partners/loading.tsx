import { PageShell } from "@/components/kit";
import { QueueSkeleton } from "@/components/staff/queue/QueueStates";

export default function PartnersLoading() {
  return (
    <PageShell title="Партнёры">
      <QueueSkeleton label="Загружаем партнёров…" leading={false} />
    </PageShell>
  );
}
