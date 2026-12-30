import { ContactAvatar } from "@/components/staff/inbox-next/ContactAvatar";
import { cn } from "@/lib/utils";

/**
 * Фото чата лида на карточке воронки (владелец 29.12.2026), то же, что в «Inbox» (PR 1866). Нет адреса вовсе — смотрящему
 * фото не положены, места под него нет; `null` — фото нет, значок человека (без инициалов, 07.12.2026).
 */
export function LeadPhoto({ url, className }: Readonly<{ url: string | null | undefined; className?: string }>) {
  return url === undefined ? null : <ContactAvatar src={url ?? undefined} badge={false} className={cn("size-8", className)} />;
}
