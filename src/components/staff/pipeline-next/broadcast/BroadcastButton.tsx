"use client";

import { SendIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useBroadcast } from "./broadcast-context";

/**
 * «Рассылка» в шапке воронки: вход в режим выбора и выход из него. Нейтральная: красная на странице одна — «Добавить лида».
 * Выбирают мышью на компьютере: на телефоне кнопки нет. Уже 66rem области — один значок, иначе поле поиска сжимается.
 */
export function BroadcastButton() {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  const { picking, start, stop } = broadcast.picks;
  return (
    <Button type="button" variant="outline" onClick={picking ? stop : start} title={picking ? undefined : "Рассылка"}
      className="hidden @[43.75rem]:inline-flex" data-testid="v3-broadcast-toggle">
      {picking ? <><XIcon aria-hidden="true" />Отменить выбор</>
        : <><SendIcon aria-hidden="true" /><span className="sr-only @[66rem]:not-sr-only">Рассылка</span></>}
    </Button>
  );
}
