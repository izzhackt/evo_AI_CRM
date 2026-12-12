import { MessageSearchHits } from "@/components/staff/chat-shared/MessageSearchHits";
import { rowTime } from "@/components/staff/case-chat/CaseChatThread";
import { caseChatHref, type CaseChatQueue } from "@/lib/platform-case-chat-contract";
import type { CaseChatMessageHit } from "@/lib/v3/case-chat-search";

/**
 * «Найдено в сообщениях» в «Переписке»: дела, где искомое слово нашлось только в тексте переписки, а не в имени студента
 * (миграция 443). Блок общий с «WhatsApp» (`MessageSearchHits`); строка открывает дело с тем же поиском и очередью.
 */
export function CaseChatNextHits({ hits, query, queue, selectedCaseId, readAt }: Readonly<{
  hits: readonly CaseChatMessageHit[]; query: string; queue: CaseChatQueue; selectedCaseId: string | null; readAt: string;
}>) {
  if (hits.length === 0) return null;
  return (
    <section aria-label="Найдено в сообщениях" data-testid="case-chat-message-hits" className="border-b border-border">
      <MessageSearchHits
        hits={hits.map((hit) => ({
          id: hit.studentCaseId,
          title: hit.studentDisplayName,
          time: rowTime(hit.messageAt, readAt),
          snippet: hit.snippet,
          href: caseChatHref(query, queue, hit.studentCaseId),
        }))}
        query={query}
        activeId={selectedCaseId}
        scroll={false}
        itemAttrs={(hit) => ({ "data-testid": "case-chat-message-hit", "data-case-chat-hit": hit.id })}
        snippetTestId="case-chat-message-hit-snippet"
      />
    </section>
  );
}
