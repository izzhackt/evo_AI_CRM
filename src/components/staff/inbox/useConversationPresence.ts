"use client";

import { useEffect, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

import { peersFromPresence, type InboxPeer, type InboxPresenceMeta, type InboxPresenceState } from "@/lib/v3/inbox-presence";

import { INBOX_TYPING_EVENT } from "./inbox-typing-signal";

export type InboxPresenceIdentity = Readonly<{
  organizationId: string;
  membershipId: string;
  shortName: string;
  fullName: string;
  realtime: Readonly<{ url: string; publishableKey: string }>;
}>;

const TYPING_HOLD_MS = 4000;
const RETRACK_MS = 4000;
const HEARTBEAT_MS = 60_000;
const RECOMPUTE_MS = 5000;
const SETTLE_MS = 1000;

/**
 * Кто ещё сейчас в этом диалоге. Входит в закрытый канал `inbox:<организация>:<диалог>` (право проверяет база), сообщает
 * «смотрит», а пока в поле ответа есть текст и были нажатия за последние ~4 с, — «печатает». Текст никуда не уходит.
 * Выходит при закрытии диалога, размонтировании и скрытой вкладке. Опроса сервера нет: только события Realtime.
 */
export function useConversationPresence(conversationId: string, identity: InboxPresenceIdentity | null): readonly InboxPeer[] {
  const [peers, setPeers] = useState<readonly InboxPeer[]>([]);
  const organizationId = identity?.organizationId;
  const membershipId = identity?.membershipId;
  const url = identity?.realtime.url;
  const key = identity?.realtime.publishableKey;
  const shortName = identity?.shortName;
  const fullName = identity?.fullName;

  useEffect(() => {
    if (!organizationId || !membershipId || !url || !key || !shortName) return;
    let cancelled = false;
    let client: SupabaseClient | undefined;
    let channel: RealtimeChannel | undefined;
    let joined = false;
    let state: InboxPresenceState = "viewing";
    let lastTrack = 0;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const meta = (): InboxPresenceMeta => ({ membershipId, shortName, fullName: fullName ?? shortName, state, at: Date.now() });
    const track = () => {
      if (!channel || !joined || document.visibilityState === "hidden") return;
      lastTrack = Date.now();
      void channel.track(meta());
    };
    const setState = (next: InboxPresenceState) => {
      if (next === state) return;
      state = next;
      track();
    };
    const recompute = () => {
      if (!channel || cancelled) return;
      const next = peersFromPresence(channel.presenceState(), membershipId, Date.now());
      if (settleTimer) clearTimeout(settleTimer);
      // Шапка не мигает: изменение показывается, когда присутствие устоялось на секунду.
      settleTimer = setTimeout(() => { if (!cancelled) setPeers((prev) => (samePeers(prev, next) ? prev : next)); }, SETTLE_MS);
    };
    const onInput = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId: string; hasText: boolean }>).detail;
      if (detail.conversationId !== conversationId) return;
      if (holdTimer) clearTimeout(holdTimer);
      if (!detail.hasText) { setState("viewing"); return; }
      if (state === "typing" && Date.now() - lastTrack > RETRACK_MS) track();
      setState("typing");
      holdTimer = setTimeout(() => setState("viewing"), TYPING_HOLD_MS);
    };
    const onVisibility = () => {
      if (!channel || !joined) return;
      if (document.visibilityState === "hidden") void channel.untrack();
      else track();
    };
    async function join() {
      try {
        client = createBrowserClient(url as string, key as string);
        const { data } = await client.auth.getSession();
        if (cancelled || !data.session) return;
        await client.realtime.setAuth(data.session.access_token);
        if (cancelled) return;
        channel = client.channel(`inbox:${organizationId}:${conversationId}`, { config: { private: true, presence: { key: membershipId } } })
          .on("presence", { event: "sync" }, recompute)
          .subscribe((status) => {
            if (cancelled) return;
            if (status === "SUBSCRIBED") { joined = true; track(); }
            else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") { joined = false; setPeers([]); }
          });
      } catch { /* Присутствие — подсказка; без него чат работает как раньше. */ }
    }
    void join();
    const heartbeat = setInterval(track, HEARTBEAT_MS);
    const staleness = setInterval(recompute, RECOMPUTE_MS); // только пересчёт в браузере: сервер не опрашивается
    window.addEventListener(INBOX_TYPING_EVENT, onInput);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      if (holdTimer) clearTimeout(holdTimer);
      if (settleTimer) clearTimeout(settleTimer);
      clearInterval(heartbeat);
      clearInterval(staleness);
      window.removeEventListener(INBOX_TYPING_EVENT, onInput);
      document.removeEventListener("visibilitychange", onVisibility);
      if (channel && client) void client.removeChannel(channel);
      setPeers([]);
    };
  }, [conversationId, organizationId, membershipId, url, key, shortName, fullName]);

  return peers;
}

function samePeers(a: readonly InboxPeer[], b: readonly InboxPeer[]): boolean {
  return a.length === b.length && a.every((peer, index) => peer.membershipId === b[index]?.membershipId && peer.state === b[index]?.state);
}
