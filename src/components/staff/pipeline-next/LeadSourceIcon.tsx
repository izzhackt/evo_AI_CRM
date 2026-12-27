import { Building2, Globe, MessageCircle, PhoneIcon, UsersRound } from "lucide-react";

import { leadSourceMark } from "@/components/staff/pipeline-next/lead-source-mark";

const ICON = "size-3.5 shrink-0";

/** Знак WhatsApp или Instagram без подписи; цвет — `color` или цвет текста родителя. Один на значок источника и на значок у фото в чатах. */
export function ChannelGlyph({ glyph, className, color }: Readonly<{ glyph: "whatsapp" | "instagram"; className: string; color?: string }>) {
  const style = color ? { color } : undefined;
  return glyph === "whatsapp" ? <MessageCircle aria-hidden="true" className={className} style={style} strokeWidth={2.25} /> : (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" className={className} style={style}>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <path d="M17.5 6.5h.01" />
    </svg>
  );
}

/** Значок канала, откуда пришёл лид. WhatsApp и Instagram — в цвете канала (токены `--source-*`), остальные — приглушённым текстом. */
export function LeadSourceIcon({ source }: Readonly<{ source: string | null | undefined }>) {
  const mark = leadSourceMark(source);
  if (!mark) return null;
  return (
    <span title={mark.label} data-testid="v3-pipeline-source" data-source-glyph={mark.glyph} className="inline-flex shrink-0 items-center text-fg-3">
      <span className="sr-only">{mark.label}</span>
      {mark.glyph === "whatsapp" || mark.glyph === "instagram" ? <ChannelGlyph glyph={mark.glyph} className={ICON} color={`var(--source-${mark.glyph})`} />
        : mark.glyph === "phone" ? <PhoneIcon aria-hidden="true" className={ICON} />
        : mark.glyph === "website" ? <Globe aria-hidden="true" className={ICON} />
        : mark.glyph === "office" ? <Building2 aria-hidden="true" className={ICON} />
        : <UsersRound aria-hidden="true" className={ICON} />}
    </span>
  );
}
