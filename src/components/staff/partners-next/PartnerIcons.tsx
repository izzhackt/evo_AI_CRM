import { Mail, PhoneIcon, StickyNoteIcon } from "lucide-react";

import { ChannelGlyph } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { B2B_CHANNEL_LABELS, type B2bContactChannel } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

/** Знак канала; WhatsApp и Instagram — в своём цвете, как во всём CRM. */
function ChannelIcon({ channel, className = "size-4" }: Readonly<{ channel: B2bContactChannel | "note"; className?: string }>) {
  const cls = cn("shrink-0", className);
  if (channel === "whatsapp" || channel === "instagram") return <ChannelGlyph glyph={channel} className={cls} color={`var(--source-${channel})`} />;
  const Icon = channel === "email" ? Mail : channel === "phone" ? PhoneIcon : StickyNoteIcon;
  return <Icon aria-hidden="true" className={cls} strokeWidth={2} />;
}

/** Канал знаком и словом для читалки — там, где слово рядом не стоит. */
export function ChannelMark({ channel }: Readonly<{ channel: B2bContactChannel | "note" }>) {
  return (
    <span className="inline-flex shrink-0 items-center" title={B2B_CHANNEL_LABELS[channel]}>
      <ChannelIcon channel={channel} />
      <span className="sr-only">{B2B_CHANNEL_LABELS[channel]}</span>
    </span>
  );
}
