/**
 * Присутствие в диалоге «WhatsApp»: кто ещё сейчас смотрит или печатает ответ в том же чате. Чистые функции без сети:
 * сборка списка из сообщений канала (их рассылает база по вызову клиента) и слова для шапки. Текст сообщения сюда не попадает никогда.
 */
export type InboxPresenceState = "viewing" | "typing";

/** Сообщение сервера на закрытом канале диалога. Время приёма ставит получатель: часы разных компьютеров не сверяются. */
export type InboxPresenceEvent = Readonly<{
  membershipId: string;
  shortName: string;
  fullName: string;
  state: InboxPresenceState | "left";
}>;

export type InboxPresenceEntry = Readonly<{
  shortName: string;
  fullName: string;
  state: InboxPresenceState;
  /** Когда пришёл последний сигнал от этого человека (подтверждение присутствия). */
  seenAt: number;
  /** Когда пришёл последний сигнал «печатает»; 0 — ни разу. */
  typingAt: number;
}>;
export type InboxPresenceEntries = Readonly<Record<string, InboxPresenceEntry>>;

export type InboxPeer = Readonly<{ membershipId: string; shortName: string; fullName: string; state: InboxPresenceState }>;

/** Клиент подтверждает присутствие примерно раз в 10 с; без сигнала дольше этого срока человека в диалоге считаем ушедшим. */
export const PRESENCE_EXPIRY_MS = 25_000;
/** «Печатает» без нового сигнала дольше этого срока считается «смотрит»: человек мог бросить ответ, не закрыв диалог. */
export const TYPING_STALE_MS = 6_000;

/** Тело сообщения канала → событие; чужие и кривые сообщения (не те поля, неизвестное состояние) отбрасываются. */
export function readPresenceEvent(raw: unknown): InboxPresenceEvent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { membershipId, shortName, fullName, state } = raw as Record<string, unknown>;
  if (typeof membershipId !== "string" || membershipId === "" || typeof shortName !== "string" || shortName.trim() === "") return null;
  if (state !== "viewing" && state !== "typing" && state !== "left") return null;
  return { membershipId, shortName: shortName.slice(0, 80), fullName: typeof fullName === "string" ? fullName.slice(0, 200) : shortName, state };
}

/** Новое событие → новое состояние канала: «ушёл» убирает человека, остальное обновляет запись и время сигнала. */
export function applyPresenceEvent(entries: InboxPresenceEntries, event: InboxPresenceEvent, now: number): InboxPresenceEntries {
  if (event.state === "left") {
    if (!(event.membershipId in entries)) return entries;
    return Object.fromEntries(Object.entries(entries).filter(([id]) => id !== event.membershipId));
  }
  const known = entries[event.membershipId];
  return {
    ...entries,
    [event.membershipId]: {
      shortName: event.shortName,
      fullName: event.fullName,
      state: event.state,
      seenAt: now,
      typingAt: event.state === "typing" ? now : known?.typingAt ?? 0,
    },
  };
}

/** Кто сейчас в диалоге, кроме меня: просроченные убраны, давнее «печатает» понижено до «смотрит»; печатающие первыми. */
export function peersFromEntries(entries: InboxPresenceEntries, selfMembershipId: string, now: number): readonly InboxPeer[] {
  const peers: InboxPeer[] = [];
  for (const [membershipId, entry] of Object.entries(entries)) {
    if (membershipId === selfMembershipId || now - entry.seenAt > PRESENCE_EXPIRY_MS) continue;
    const typing = entry.state === "typing" && now - entry.typingAt <= TYPING_STALE_MS;
    peers.push({ membershipId, shortName: entry.shortName, fullName: entry.fullName, state: typing ? "typing" : "viewing" });
  }
  return peers.sort((a, b) => (a.state === b.state ? a.shortName.localeCompare(b.shortName, "ru") : a.state === "typing" ? -1 : 1));
}

export type InboxPresenceLine = Readonly<{ text: string; typing: boolean; title: string }>;

/** Слова для шапки: «Айкуль С. печатает…», «Айкуль С. смотрит», «Айкуль С. и ещё 1 смотрят»; никого нет — `null`. */
export function presenceLine(peers: readonly InboxPeer[]): InboxPresenceLine | null {
  const [first] = peers;
  if (!first) return null;
  const typers = peers.filter((peer) => peer.state === "typing").length;
  const title = peers.map((peer) => peer.fullName).join(", ");
  const rest = peers.length - 1;
  if (rest === 0) return { text: `${first.shortName} ${typers ? "печатает…" : "смотрит"}`, typing: typers > 0, title };
  if (typers === 0) return { text: `${first.shortName} и ещё ${rest} смотрят`, typing: false, title };
  if (typers === peers.length) return { text: `${first.shortName} и ещё ${rest} печатают…`, typing: true, title };
  return { text: `${first.shortName} печатает…, ещё ${rest} смотрят`, typing: true, title };
}
