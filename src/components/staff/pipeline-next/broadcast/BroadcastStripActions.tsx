"use client";

import { Button } from "@/components/ui/button";
import type { FunnelBroadcastStatus } from "@/lib/v3/funnel-broadcast-contract";

import { useBroadcast } from "./broadcast-context";
import { BroadcastConfirm } from "./BroadcastConfirm";
import { BroadcastEnable } from "./BroadcastEnable";

/** Что можно сделать с рассылкой: идёт — пауза и стоп, на паузе — продолжить и стоп, закончена — закрыть. */
export function BroadcastStripActions({ status }: Readonly<{ status: FunnelBroadcastStatus }>) {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  const { state, busy, control, dismiss } = broadcast.run;
  if (status === "stopped" || status === "finished") {
    return <Button type="button" variant="outline" onClick={dismiss}>Закрыть</Button>;
  }
  const switchedOff = state !== null && !state.enabled;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {switchedOff ? <BroadcastEnable /> : null}
      {status === "running" ? <Button type="button" variant="outline" disabled={busy} onClick={() => control("pause")}>Пауза</Button>
        : switchedOff ? null
        : <Button type="button" variant="outline" disabled={busy} onClick={() => control("resume")}>Продолжить</Button>}
      <BroadcastConfirm title="Остановить рассылку?" confirmLabel="Остановить" onConfirm={() => control("stop")}
        description="Тем, кому ещё не отправлено, сообщение не уйдёт. Продолжить будет нельзя."
        trigger={<Button type="button" variant="destructive" disabled={busy}>Остановить</Button>} />
    </div>
  );
}
