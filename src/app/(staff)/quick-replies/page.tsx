import { PartShell } from "@/components/staff/PartShell";
import { QuickRepliesScreen } from "@/components/staff/quick-replies/QuickRepliesScreen";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { readQuickReplyEntries } from "@/lib/v3/quick-replies-editor-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Быстрые ответы" };

export default async function QuickRepliesPage() {
  const actor = await requireV3PageActor("/quick-replies");
  const entries = await readQuickReplyEntries(actor);
  return (
    <PartShell title="Быстрые ответы" count={entries?.length ?? null} testId="v3-quick-replies" width="narrow">
      <QuickRepliesScreen entries={entries} canEdit={!isStaffPreview(actor)} />
    </PartShell>
  );
}
