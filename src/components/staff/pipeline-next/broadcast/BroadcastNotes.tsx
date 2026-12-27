"use client";

import { HelpTip } from "@/components/kit/HelpTip";
import { Button } from "@/components/ui/button";

import { useBroadcast } from "./broadcast-context";
import { isOver, sendBlocker } from "./broadcast-model";
import { ERROR_WORDS, paceLine } from "./broadcast-words";
import { BroadcastDisable, BroadcastEnable } from "./BroadcastEnable";

/** Что мешает отправить прямо сейчас — на виду, над списком людей. */
export function BroadcastBlocked() {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  const { state, failed, error, refresh } = broadcast.run;
  if (!state) {
    return failed ? (
      <p role="alert" className="flex flex-wrap items-center gap-2 t-body-compact text-danger">
        Не получилось проверить, можно ли рассылать.
        <Button type="button" variant="outline" onClick={() => void refresh()}>Повторить</Button>
      </p>
    ) : <p role="status" className="t-body-compact text-fg-3">Проверяем…</p>;
  }
  if (sendBlocker(state) === null && state.channelReady && !error) return null;
  return (
    <div className="grid gap-2">
      {state.enabled ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-border bg-warn-weak px-3 py-2">
          <p className="t-item text-warn">{ERROR_WORDS.disabled}</p>
          <BroadcastEnable />
        </div>
      )}
      {state.senderOnline ? null : <p role="alert" className="t-body-compact text-danger">{ERROR_WORDS.sender_offline}</p>}
      {state.broadcast && !isOver(state.broadcast) ? <p role="alert" className="t-body-compact text-danger">{ERROR_WORDS.busy}</p> : null}
      {state.channelReady ? null : <p className="t-body-compact text-warn">Номер WhatsApp сейчас не готов.</p>}
      {error ? <p role="alert" className="t-body-compact text-danger">{error}</p> : null}
    </div>
  );
}

/** Темп, срок и риск блокировки номера: коротко, объяснение паузы — за «?». */
export function BroadcastPace() {
  const broadcast = useBroadcast();
  if (!broadcast) return null;
  return (
    <div className="grid gap-3">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 t-body-compact tabular-nums text-fg-2">{paceLine(broadcast.run.state, broadcast.picks.selection.picked.size)}</p>
        <HelpTip label="Почему так медленно">Пауза нужна, чтобы WhatsApp не принял рассылку за спам.</HelpTip>
      </div>
      <p className="rounded-ctl border border-border bg-warn-weak px-3 py-2 t-body-compact text-warn">
        WhatsApp может заблокировать номер, особенно если получатели жалуются.
      </p>
      <BroadcastDisable />
    </div>
  );
}
