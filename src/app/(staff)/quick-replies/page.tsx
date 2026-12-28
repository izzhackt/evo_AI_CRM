import { PartShell } from "@/components/staff/PartShell";
import { QuickRepliesScreen } from "@/components/staff/quick-replies/QuickRepliesScreen";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { readOwnQuickReplies, readQuickReplyEntries } from "@/lib/v3/quick-replies-editor-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Быстрые ответы" };

export default async function QuickRepliesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireV3PageActor("/quick-replies");
  const [own, params] = await Promise.all([readOwnQuickReplies(actor), searchParams]);
  const version = own === "none" || params.version === "common" ? "common" : "own";
  const entries = version === "common" ? await readQuickReplyEntries(actor) : typeof own === "object" ? own.entries : null;
  return (
    <PartShell title="Быстрые ответы" count={entries?.length ?? null} testId="v3-quick-replies" width="narrow">
      <QuickRepliesScreen key={version} entries={entries} canEdit={!isStaffPreview(actor)} version={version}
        hasOwn={own !== "none"} started={typeof own === "object" && own.started} />
    </PartShell>
  );
}
