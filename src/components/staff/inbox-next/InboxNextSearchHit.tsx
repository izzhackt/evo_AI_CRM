import { MessageSearchHits } from "@/components/staff/chat-shared/MessageSearchHits";
import type { InboxMessageHit } from "@/lib/v3/inbox-search";

/**
 * «Найдено в сообщениях» у «WhatsApp»: чаты, где искомое слово нашлось только в тексте переписки (не в имени и не в номере).
 * Сам блок общий с «Перепиской» (`MessageSearchHits`); здесь только имя с номером в подсказке и метки для проверок.
 * Блок стоит под списком и не участвует в его курсоре: «Ранее →» листает только чаты по имени и номеру.
 */
export function InboxNextSearchHits({ hits, query, activeId }: Readonly<{
  hits: readonly InboxMessageHit[];
  query: string | null;
  activeId: string | null;
}>) {
  if (hits.length === 0) return null;
  return (
    <li data-testid="v3-inbox-message-hits" className="border-b border-border">
      <MessageSearchHits
        hits={hits.map((hit) => ({
          id: hit.id,
          title: hit.person,
          titleHint: hit.phone ? `${hit.person} · ${hit.phone}` : hit.person,
          time: hit.updatedAt,
          snippet: hit.snippet,
          href: hit.href,
        }))}
        query={query}
        activeId={activeId}
        itemAttrs={(hit) => ({ "data-testid": "v3-inbox-message-hit", "data-conversation-id": hit.id })}
        snippetTestId="v3-inbox-message-hit-snippet"
      />
    </li>
  );
}
