"use client";

import { useCallback, useRef, useState } from "react";

import { DIAL_COPY, dialRouteAnswer } from "@/lib/v3/telephony-dial";

export type DialTarget = Readonly<{ leadId: string } | { phone: string }>;

function targetKey(target: DialTarget): string {
  return "leadId" in target ? target.leadId : target.phone.replace(/\D/gu, "");
}

/**
 * Набор из телефона: тот же маршрут, что у кнопки «Позвонить» в карточке, и то же правило повтора — пока наш маршрут не
 * ответил, повтор того же номера идёт с прежним `requestId` и второго звонка не создаёт. Решает и считает лимиты база.
 */
export function usePhoneDial(onSent: () => void): Readonly<{ pending: boolean; note: string | null; clear: () => void; dial: (target: DialTarget) => Promise<boolean> }> {
  const attempt = useRef<Readonly<{ key: string; requestId: string }> | null>(null);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const dial = useCallback(async (target: DialTarget) => {
    const key = targetKey(target);
    const requestId = attempt.current?.key === key ? attempt.current.requestId : crypto.randomUUID();
    attempt.current = { key, requestId };
    setPending(true);
    setNote(null);
    try {
      const response = await fetch("/api/v3/telephony/dial", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...target, requestId }),
      });
      const body: unknown = await response.json().catch(() => null);
      const answer = dialRouteAnswer(response.ok, body, "phone" in target);
      if (answer.answered) attempt.current = null;
      const sent = response.ok && answer.answered;
      // Принятый набор показывает окно звонка; слова нужны, только когда окна не будет.
      setNote(sent && (body as { status?: unknown }).status === "sent" && (body as { replayed?: unknown }).replayed !== true ? null : answer.note);
      if (sent) onSent();
      return sent;
    } catch {
      setNote(DIAL_COPY.network);
      return false;
    } finally {
      setPending(false);
    }
  }, [onSent]);
  return { pending, note, clear: useCallback(() => setNote(null), []), dial };
}
