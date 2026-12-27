"use client";

import { useRef } from "react";

import { DetailSheet } from "@/components/kit/DetailSheet";
import { sheetEscape } from "@/components/staff/panel/sheet-escape";
import { QUEUE_CONFIRM } from "@/components/staff/queue/queue-buttons";
import { Button } from "@/components/ui/button";

import { useBroadcast } from "./broadcast-context";
import { toPeople } from "./broadcast-words";
import { BroadcastMessage } from "./BroadcastMessage";
import { BroadcastBlocked, BroadcastPace } from "./BroadcastNotes";
import { BroadcastRecipients } from "./BroadcastRecipients";
import { useBroadcastSend } from "./useBroadcastSend";

/** Подвал панели: «Отмена» и «Отправить N людям» (тёмная, как прочие подтверждения в панелях). */
export function BroadcastPanelFooter() {
  const broadcast = useBroadcast();
  const { ready, pending, error, send } = useBroadcastSend();
  if (!broadcast) return null;
  const count = broadcast.picks.selection.picked.size;
  return (
    <>
      {error ? <p role="alert" className="me-auto self-center t-body-compact text-danger">{error}</p> : null}
      <Button type="button" variant="outline" onClick={broadcast.picks.closePanel}>Отмена</Button>
      <button type="button" className={QUEUE_CONFIRM} disabled={!ready} onClick={() => void send()} data-testid="v3-broadcast-send">
        {pending ? "Запускаем…" : count > 0 ? `Отправить ${toPeople(count)}` : "Отправить"}
      </button>
    </>
  );
}

/** Тело панели: кому, что пишем и с какой скоростью уйдёт. */
export function BroadcastPanelBody({ onMenuChange }: Readonly<{ onMenuChange: (open: boolean) => void }>) {
  return (
    <div className="grid gap-5" data-testid="v3-broadcast-panel">
      <BroadcastBlocked />
      <BroadcastRecipients />
      <BroadcastMessage onMenuChange={onMenuChange} />
      <BroadcastPace />
    </div>
  );
}

export function BroadcastPanel() {
  const broadcast = useBroadcast();
  /** Открыт список «/»: первая Esc закрывает его, а не панель. */
  const menuOpen = useRef(false);
  if (!broadcast) return null;
  const { panelOpen, closePanel, picking } = broadcast.picks;
  return (
    <DetailSheet title="Рассылка" open={panelOpen} onOpenChange={(open) => { if (!open) closePanel(); }} footer={<BroadcastPanelFooter />}
      onEscapeKeyDown={(event) => { if (menuOpen.current) event.preventDefault(); else sheetEscape(event); }}
      onCloseAutoFocus={(event) => {
        // Отправлено: кнопки «Написать» больше нет — фокус на «Рассылка» в шапке.
        if (picking) return;
        event.preventDefault();
        document.querySelector<HTMLElement>('[data-testid="v3-broadcast-toggle"]')?.focus();
      }}>
      <BroadcastPanelBody onMenuChange={(open) => { menuOpen.current = open; }} />
    </DetailSheet>
  );
}
