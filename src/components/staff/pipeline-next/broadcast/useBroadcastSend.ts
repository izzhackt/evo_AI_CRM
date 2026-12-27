"use client";

import { useRef, useState } from "react";

import { createFunnelBroadcastAction } from "@/lib/funnel-broadcast-actions";
import { noteStaleDeployment } from "@/lib/stale-deployment";
import { FUNNEL_BROADCAST_MAX_LEADS, normalizeFunnelBroadcastText } from "@/lib/v3/funnel-broadcast-contract";

import { useBroadcast } from "./broadcast-context";
import { sendBlocker } from "./broadcast-model";
import { ERROR_WORDS, textRefusal } from "./broadcast-words";

export const BROADCAST_TEXT_ID = "broadcast-text";

/** «Отправить N людям»: один запуск за раз, повтор того же черновика идёт с тем же requestId. */
export function useBroadcastSend() {
  const broadcast = useBroadcast();
  const [pending, setPending] = useState(false);
  /** Отказ относится к черновику, с которым нажали: изменили текст — он уходит. */
  const [refusal, setRefusal] = useState<Readonly<{ text: string; message: string }> | null>(null);
  const inFlight = useRef(false);
  const count = broadcast?.picks.selection.picked.size ?? 0;
  const draft = broadcast?.picks.text ?? "";
  const blocker = sendBlocker(broadcast?.run.state ?? null);
  const ready = !pending && count > 0 && count <= FUNNEL_BROADCAST_MAX_LEADS && blocker === null;

  async function send() {
    if (!broadcast || inFlight.current) return;
    const { picks, run } = broadcast;
    const refuse = (message: string) => setRefusal({ text: picks.text, message });
    const text = normalizeFunnelBroadcastText(picks.text);
    if (text === null) {
      refuse(textRefusal(picks.text));
      document.getElementById(BROADCAST_TEXT_ID)?.focus();
      return;
    }
    const leadIds = [...picks.selection.picked.keys()];
    inFlight.current = true;
    setPending(true);
    setRefusal(null);
    try {
      const result = await createFunnelBroadcastAction({ leadIds, text, requestId: picks.requestId(leadIds, text) });
      if (result.ok) picks.stop();
      else refuse(ERROR_WORDS[result.code]);
    } catch (cause) {
      if (!noteStaleDeployment(cause)) refuse(ERROR_WORDS.unavailable);
    }
    await run.refresh();
    inFlight.current = false;
    setPending(false);
  }

  const tooMany = count > FUNNEL_BROADCAST_MAX_LEADS ? `Не больше ${FUNNEL_BROADCAST_MAX_LEADS} человек за раз.` : null;
  // Выключено, отправщик молчит или идёт другая — об этом уже сказано сверху панели, второй раз не повторяем.
  return { ready, pending, error: refusal?.text === draft && blocker === null ? refusal.message : tooMany, send };
}
