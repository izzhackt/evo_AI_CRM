"use client";

import { Button } from "@/components/ui/button";

import { useBroadcast } from "./broadcast-context";
import { BroadcastConfirm } from "./BroadcastConfirm";

/** Выключатель рассылок выключен: включает его администратор, после подтверждения. */
export function BroadcastEnable() {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  const { busy, enable } = broadcast.run;
  return (
    <BroadcastConfirm title="Включить рассылки?" confirmLabel="Включить" onConfirm={enable}
      description="Администраторы смогут отправлять одно сообщение многим людям. WhatsApp может заблокировать номер."
      trigger={<Button type="button" variant="outline" disabled={busy}>Включить рассылки</Button>} />
  );
}

/** Выключить совсем: идущая встаёт на паузу (миграция 481), включить снова можно здесь же. */
export function BroadcastDisable() {
  const broadcast = useBroadcast();
  if (!broadcast?.run.state?.enabled) return null;
  const { busy, disable } = broadcast.run;
  return (
    <BroadcastConfirm title="Выключить рассылки?" confirmLabel="Выключить" onConfirm={disable}
      description="Идущая рассылка встанет на паузу. Включить рассылки снова можно здесь же."
      trigger={<Button type="button" variant="ghost" className="justify-self-start" disabled={busy}>Выключить рассылки</Button>} />
  );
}
