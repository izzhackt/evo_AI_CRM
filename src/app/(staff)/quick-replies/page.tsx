import { QuickRepliesScreen } from "@/components/staff/quick-replies/QuickRepliesScreen";
import { isStaffPreview } from "@/lib/platform-access";
import { requireV3PageActor } from "@/lib/platform-guards";
import { readAiAutoPackages } from "@/lib/v3/ai-auto-packages-source";
import { readQuickReplyPackages } from "@/lib/v3/quick-reply-packages-source";

export const dynamic = "force-dynamic";
export const metadata = { title: "Быстрые ответы" };

export default async function QuickRepliesPage() {
  const actor = await requireV3PageActor("/quick-replies");
  const [data, auto] = await Promise.all([readQuickReplyPackages(actor), readAiAutoPackages(actor)]);
  return <QuickRepliesScreen data={data} auto={auto?.canManage ? auto : null} readOnly={isStaffPreview(actor)} />;
}
