import { BriefcaseBusiness, Building2, GraduationCap, Handshake, Languages, Mail, PhoneIcon, School, StickyNoteIcon, type LucideIcon } from "lucide-react";

import { ChannelGlyph } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { B2B_CHANNEL_LABELS, B2B_KIND_LABELS, type B2bContactChannel, type B2bKind } from "@/lib/v3/b2b";
import { cn } from "@/lib/utils";

const KIND_ICONS: Readonly<Record<B2bKind, LucideIcon>> = {
  school: School,
  learning_center: GraduationCap,
  language_school: Languages,
  agency: Handshake,
  employer: BriefcaseBusiness,
  other: Building2,
};

/** Вид организации знаком: школу от агентства видно без чтения. Слово — в подсказке, на строке и в шапке. */
export function KindTile({ kind, className }: Readonly<{ kind: B2bKind; className?: string }>) {
  const Icon = KIND_ICONS[kind];
  return (
    <span aria-hidden="true" title={B2B_KIND_LABELS[kind]}
      className={cn("flex size-10 shrink-0 items-center justify-center rounded-ctl border border-border bg-surface text-fg-2", className)}>
      <Icon className="size-5" strokeWidth={1.75} />
    </span>
  );
}

/** Знак канала; WhatsApp и Instagram — в своём цвете, как во всём CRM. */
export function ChannelIcon({ channel, className = "size-4" }: Readonly<{ channel: B2bContactChannel | "note"; className?: string }>) {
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
