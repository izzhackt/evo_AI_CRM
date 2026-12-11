/**
 * Присутствие в диалоге «WhatsApp»: кто ещё сейчас смотрит или печатает ответ в том же чате. Чистые функции без сети:
 * сборка списка из состояния Realtime Presence и слова для шапки. Текст сообщения сюда не попадает никогда.
 */
export type InboxPresenceState = "viewing" | "typing";

export type InboxPresenceMeta = Readonly<{
  membershipId: string;
  shortName: string;
  fullName: string;
  state: InboxPresenceState;
  /** Время последнего изменения у отправителя, мс. */
  at: number;
}>;

export type InboxPeer = Readonly<{ membershipId: string; shortName: string; fullName: string; state: InboxPresenceState }>;

/** «Печатает» без новых нажатий дольше этого срока считается «смотрит»: кто-то мог уйти, не очистив поле. */
export const TYPING_FRESH_MS = 10_000;
/** Запись без обновления дольше этого срока — потерянное соединение; клиент подтверждает присутствие раз в минуту. */
export const VIEWING_FRESH_MS = 150_000;

function readMeta(raw: unknown): InboxPresenceMeta | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { membershipId, shortName, fullName, state, at } = raw as Record<string, unknown>;
  if (typeof membershipId !== "string" || membershipId === "" || typeof shortName !== "string" || shortName.trim() === "") return null;
  if (state !== "viewing" && state !== "typing") return null;
  return {
    membershipId,
    shortName: shortName.slice(0, 80),
    fullName: typeof fullName === "string" ? fullName.slice(0, 200) : shortName,
    state,
    at: typeof at === "number" && Number.isFinite(at) ? at : 0,
  };
}

/**
 * Состояние канала (`{ ключ: [запись, …] }`) → другие сотрудники в диалоге. Себя (любая вкладка) убираем; одного человека
 * в нескольких вкладках считаем один раз, «печатает» сильнее «смотрит»; устаревшие записи понижаются или отбрасываются.
 */
export function peersFromPresence(
  state: Readonly<Record<string, readonly unknown[]>>,
  selfMembershipId: string,
  now: number,
): readonly InboxPeer[] {
  const byPerson = new Map<string, InboxPeer>();
  for (const entries of Object.values(state)) {
    for (const raw of entries) {
      const meta = readMeta(raw);
      if (!meta || meta.membershipId === selfMembershipId) continue;
      const age = now - meta.at;
      if (meta.at > 0 && age > VIEWING_FRESH_MS) continue;
      const fresh = meta.at === 0 || age <= TYPING_FRESH_MS;
      const effective: InboxPresenceState = meta.state === "typing" && fresh ? "typing" : "viewing";
      const known = byPerson.get(meta.membershipId);
      if (known && (known.state === "typing" || effective === "viewing")) continue;
      byPerson.set(meta.membershipId, { membershipId: meta.membershipId, shortName: meta.shortName, fullName: meta.fullName, state: effective });
    }
  }
  return [...byPerson.values()].sort((a, b) =>
    a.state === b.state ? a.shortName.localeCompare(b.shortName, "ru") : a.state === "typing" ? -1 : 1);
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
