"use client";

import { useEffect, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

import {
  applyPresenceEvent, peersFromEntries, readPresenceEvent, type InboxPeer, type InboxPresenceEntries, type InboxPresenceState,
} from "@/lib/v3/inbox-presence";

import { INBOX_TYPING_EVENT } from "./inbox-typing-signal";

export type InboxPresenceIdentity = Readonly<{
  organizationId: string;
  membershipId: string;
  realtime: Readonly<{ url: string; publishableKey: string }>;
}>;

const TYPING_HOLD_MS = 4000;
const TYPING_REPEAT_MS = 4000;
const HEARTBEAT_MS = 10_000;
const RECOMPUTE_MS = 3000;
const SETTLE_MS = 1000;

/** Состояние уходит на сервер (он проверяет право, подписывает именем из базы и рассылает); браузер в Realtime ничего не пишет. */
function ping(conversationId: string, state: InboxPresenceState | "left", keepalive = false): void {
  void fetch("/api/v3/inbox/presence", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, state }), keepalive,
  }).catch(() => undefined);
}

/**
 * Кто ещё сейчас в этом диалоге. Слушает закрытый канал `inbox:<организация>:<диалог>` (право проверяет база) и сообщает
 * серверу: «смотрит» при открытии и раз в ~10 с, пока вкладка видна; «печатает», пока в поле ответа есть текст и были
 * нажатия за последние ~4 с; «ушёл» при закрытии, размонтировании и скрытой вкладке. Текст никуда не уходит.
 */
export function useConversationPresence(conversationId: string, identity: InboxPresenceIdentity | null): readonly InboxPeer[] {
  const [peers, setPeers] = useState<readonly InboxPeer[]>([]);
  const organizationId = identity?.organizationId;
  const membershipId = identity?.membershipId;
  const url = identity?.realtime.url;
  const key = identity?.realtime.publishableKey;

  useEffect(() => {
    if (!organizationId || !membershipId || !url || !key) return;
    let cancelled = false;
    let client: SupabaseClient | undefined;
    let channel: RealtimeChannel | undefined;
    let entries: InboxPresenceEntries = {};
    let state: InboxPresenceState = "viewing";
    let lastPing = 0;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const visible = () => document.visibilityState !== "hidden";
    const recompute = () => {
      if (cancelled) return;
      const next = peersFromEntries(entries, membershipId, Date.now());
      if (settleTimer) clearTimeout(settleTimer);
      // Шапка не мигает: изменение показывается, когда присутствие устоялось на секунду.
      settleTimer = setTimeout(() => { if (!cancelled) setPeers((prev) => (samePeers(prev, next) ? prev : next)); }, SETTLE_MS);
    };
    const send = (next: InboxPresenceState) => { lastPing = Date.now(); if (visible()) ping(conversationId, next); };
    const onInput = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId: string; hasText: boolean }>).detail;
      if (detail.conversationId !== conversationId) return;
      if (holdTimer) clearTimeout(holdTimer);
      if (!detail.hasText) { if (state !== "viewing") { state = "viewing"; send(state); } return; }
      // Печатает: сообщить о смене сразу, дальше повторять не чаще раза в ~4 с, пока идут нажатия.
      if (state !== "typing" || Date.now() - lastPing > TYPING_REPEAT_MS) { state = "typing"; send(state); }
      holdTimer = setTimeout(() => { state = "viewing"; send(state); }, TYPING_HOLD_MS);
    };
    const onVisibility = () => { if (visible()) ping(conversationId, state); else ping(conversationId, "left", true); };
    async function listen() {
      try {
        client = createBrowserClient(url as string, key as string);
        const { data } = await client.auth.getSession();
        if (cancelled || !data.session) return;
        await client.realtime.setAuth(data.session.access_token);
        if (cancelled) return;
        channel = client.channel(`inbox:${organizationId}:${conversationId}`, { config: { private: true } })
          .on("broadcast", { event: "presence" }, (message) => {
            const event = readPresenceEvent((message as { payload?: unknown }).payload);
            if (!event) return;
            entries = applyPresenceEvent(entries, event, Date.now());
            recompute();
          })
          .subscribe((status) => {
            if (cancelled) return;
            if (status === "SUBSCRIBED") { if (visible()) ping(conversationId, state); }
            else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") { entries = {}; setPeers([]); }
          });
      } catch { /* Присутствие — подсказка; без него чат работает как раньше. */ }
    }
    void listen();
    const heartbeat = setInterval(() => { if (visible()) ping(conversationId, state); }, HEARTBEAT_MS);
    const staleness = setInterval(recompute, RECOMPUTE_MS); // только пересчёт в браузере: сервер не опрашивается
    window.addEventListener(INBOX_TYPING_EVENT, onInput);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onVisibility);
    return () => {
      cancelled = true;
      if (holdTimer) clearTimeout(holdTimer);
      if (settleTimer) clearTimeout(settleTimer);
      clearInterval(heartbeat);
      clearInterval(staleness);
      window.removeEventListener(INBOX_TYPING_EVENT, onInput);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onVisibility);
      ping(conversationId, "left", true);
      if (channel && client) void client.removeChannel(channel);
      setPeers([]);
    };
  }, [conversationId, organizationId, membershipId, url, key]);

  return peers;
}

function samePeers(a: readonly InboxPeer[], b: readonly InboxPeer[]): boolean {
  return a.length === b.length && a.every((peer, index) => peer.membershipId === b[index]?.membershipId && peer.state === b[index]?.state);
}
