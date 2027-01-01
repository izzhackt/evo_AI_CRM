import Link from "next/link";

import { StatusChip } from "@/components/staff/blocks/StatusChip";
import { Button } from "@/components/ui/button";
import {
  B2B_FEED_STEP, B2B_KIND_LABELS, B2B_STAGE_LABELS, b2bHref, b2bNextMessageKind, b2bThreadSubject, type B2bCard, type B2bKind,
  type B2bMessageChannel, type B2bMessageKind,
} from "@/lib/v3/b2b";
import type { B2bGmailSend } from "@/lib/v3/b2b-gmail";

import { PartnerDetails } from "./PartnerDetails";
import { PartnerDock } from "./PartnerDock";
import { PartnerThread } from "./PartnerThread";
import { UnclaimedChats } from "./UnclaimedChats";

/** Куда писать по умолчанию: в тот чат, где партнёр написал, иначе почтой. Напоминание бывает только почтой. */
function defaultChannel(card: B2bCard, kind: B2bMessageKind): B2bMessageChannel {
  if (kind === "reminder") return "email";
  const chat = card.chats.find((item) => item.linked && !item.excluded && item.lastInboundMessageId);
  return chat ? chat.channel : "email";
}

/** Открытый партнёр: кто это, вся переписка и внизу следующий шаг. Этап и остальное — под «О партнёре». */
export function PartnerConversation({ card, kind: filter = null, about = false, gmail = null, readOnly, nowIso }: Readonly<{
  card: B2bCard; gmail?: B2bGmailSend | null; kind?: B2bKind | null; /** Вместо переписки открыта карточка (`?view=about`). */ about?: boolean;
  readOnly: boolean; nowIso: string;
}>) {
  const { partner } = card;
  const kind = b2bNextMessageKind(card.feed);
  // Фильтр списка и число показанных писем переживают переход к карточке и обратно.
  const here = { partner: partner.id, kind: filter, letters: card.feed.length };
  return (
    <article aria-labelledby="b2b-partner" className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg @max-2xl:min-h-[28rem]">
      <header className="flex items-center gap-2 border-b border-border bg-surface px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 id="b2b-partner" title={partner.name} className="t-record-title truncate text-fg">{partner.name}</h2>
          <p className="t-body-compact truncate text-fg-2">{[B2B_KIND_LABELS[partner.kind], partner.city, partner.country].filter(Boolean).join(", ")}</p>
        </div>
        {/* Этап здесь, только когда без него решили бы иначе: «Не писать» или «Не интересно». */}
        <span className="shrink-0">
          {partner.doNotContact ? <StatusChip label={partner.doNotContactReason === "asked" ? "Просили не писать" : "Не писать"} tone="danger" />
            : partner.stage === "declined" ? <StatusChip label={B2B_STAGE_LABELS.declined} /> : null}
        </span>
        <Button asChild variant="ghost">
          {/* Поле под перепиской при этом не снимается: набранное остаётся, спрашивать не о чем. */}
          <Link href={b2bHref({ ...here, about: !about })} prefetch={false} scroll={false} data-keeps-input="">{about ? "К переписке" : "О партнёре"}</Link>
        </Button>
      </header>
      <UnclaimedChats partnerId={partner.id} chats={card.chats} readOnly={readOnly} />
      {about ? <PartnerDetails card={card} readOnly={readOnly} nowIso={nowIso} /> : (
        <PartnerThread items={card.feed} total={card.feedTotal} earlierHref={b2bHref({ ...here, letters: card.feed.length + B2B_FEED_STEP })}
          nowIso={nowIso} letter={card.pending !== null} />
      )}
      {/* Письмо под карточкой спрятано, а не снято: начатый текст и ключ отправки остаются. */}
      <div hidden={about} className="contents">
        <PartnerDock partner={partner} contacts={card.contacts} pending={card.pending} chats={card.chats} gmail={gmail} channel={defaultChannel(card, kind)}
          kind={kind} thread={b2bThreadSubject(card.feed)} awaitingSince={card.awaitingSince}
          tall={card.feed.length === 0 && card.pending !== null} readOnly={readOnly} />
      </div>
    </article>
  );
}
