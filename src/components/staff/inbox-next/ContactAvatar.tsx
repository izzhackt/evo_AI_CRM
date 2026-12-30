"use client";

import { UserRoundIcon } from "lucide-react";

import { ChannelGlyph } from "@/components/staff/pipeline-next/LeadSourceIcon";
import { cn } from "@/lib/utils";

/** Картинка не открылась: Chromium рисует поверх значка «битую» даже при `alt=""`, поэтому убираем её совсем. */
const drop = (image: HTMLImageElement) => { image.hidden = true; };
/** То же для картинки, не открывшейся раньше, чем React подключил `onError`. Ленивая и ещё не загруженная — `complete: false`. */
const dropBroken = (image: HTMLImageElement | null) => { if (image?.complete && image.naturalWidth === 0) drop(image); };

/**
 * Фото собеседника кругом, как в списке чатов amoCRM (просьба владельца 27.12.2026), со значком канала справа внизу.
 * Без фото — нейтральный значок человека: кругов с инициалами нет (правило 07.12.2026). Фото лежит поверх значка, и
 * незагрузившаяся картинка оставляет значок на виду. Канал по умолчанию — WhatsApp; читалке называется только Instagram.
 * `badge={false}` — без значка канала: на карточке воронки (29.12.2026) канал уже назван значком источника.
 */
export function ContactAvatar({ src, channel, badge = true, className }: Readonly<{ src?: string; channel?: "instagram"; badge?: boolean; className?: string }>) {
  const glyph = channel ?? "whatsapp";
  return (
    <span className={cn("relative block size-10 shrink-0", className)} data-testid="v3-contact-avatar" data-channel={badge ? glyph : undefined}>
      <span className="relative flex size-full items-center justify-center overflow-hidden rounded-full border border-border bg-surface-2 text-fg-3">
        <UserRoundIcon aria-hidden="true" className="size-5" />
        {/* `key`: при смене чата фото прежнего человека не держится на экране, пока грузится новое. */}
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- фото с нашего маршрута под входом сотрудника: оптимизатор Next куку не передаёт
          <img key={src} ref={dropBroken} onError={(event) => drop(event.currentTarget)} src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
        ) : null}
      </span>
      {badge ? (
        <span
          className="absolute -end-1 -bottom-0.5 flex size-4.5 items-center justify-center rounded-full border-2 border-surface text-on-accent"
          style={{ backgroundColor: `var(--source-${glyph})` }}
        >
          <ChannelGlyph glyph={glyph} className="size-2.5" />
        </span>
      ) : null}
      {badge && channel === "instagram" ? <span className="sr-only">Instagram</span> : null}
    </span>
  );
}
