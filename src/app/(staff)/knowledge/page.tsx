import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/kit";
import { KnowledgeDocuments } from "@/components/staff/knowledge/KnowledgeDocuments";
import { KnowledgeSnippets } from "@/components/staff/knowledge/KnowledgeSnippets";
import { KnowledgeLibrarySkeleton } from "@/components/staff/knowledge/KnowledgeSkeleton";
import { KnowledgeNextLazy } from "@/components/staff/knowledge/next/KnowledgeNextLazy";
import { CompanyFactsNext } from "@/components/staff/knowledge/facts/CompanyFactsNext";
import { requireV3PageActor } from "@/lib/platform-guards";
import { readCompanyFacts } from "@/lib/v3/company-facts-source";
import { requireKnowledgeAdmin } from "@/lib/v3/knowledge-library-source";
export const dynamic = "force-dynamic";
export const metadata = { title: "База знаний" };
export default async function KnowledgePart({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireV3PageActor("/knowledge"); requireKnowledgeAdmin(actor);
  const query = await searchParams;
  if (query.tab === "snippets") redirect("/knowledge?section=snippets");
  const section = query.section === "documents" || query.section === "snippets" || query.section === "facts" ? query.section : null;
  // «Факты» (миграции 381 и 396; из «Настроек» сюда 07.12.2026): читаются только в своём разделе; права (`ai.agent.use`) проверяет база.
  const facts = section === "facts" ? await readCompanyFacts(actor) : null;
  // Просмотр роли сюда не доходит (`requireKnowledgeAdmin`), поэтому режима только чтения у «Фактов» здесь нет; правку решает база (`canManage`).
  // «Новый вид» (единственный вид, #1327): вкладки разделов, таблицы и панели.
  return <Suspense fallback={<PageShell title="База знаний"><KnowledgeLibrarySkeleton /></PageShell>}><KnowledgeNextLazy commandScope={`${actor.organizationId}:${actor.membershipId}`} section={section}>
    {section === "documents" ? <KnowledgeDocuments actor={actor} embedded next /> : section === "snippets" ? <KnowledgeSnippets actor={actor} next />
      : facts ? <CompanyFactsNext read={facts} readOnly={false} /> : null}
  </KnowledgeNextLazy></Suspense>;
}
