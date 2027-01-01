/**
 * «@» в поле командного чата: кого подсказать и что получится после выбора. Чистая логика без React: имя встаёт в текст
 * коротким («@Имя Ф.»), а человек — в список упоминаний черновика (тот же список, что за кнопкой «@»).
 */
import { shortPersonName } from "../components/staff/queue/person-name.ts";
import type { TeamChatParticipant } from "./platform-team-chat.ts";
import { rankBySearch } from "./search-match.ts";
import { findTextTrigger, type TextTrigger } from "./text-trigger.ts";

export const TEAM_CHAT_MENTION_MENU_LIMIT = 8;
/** Столько людей принимает одно сообщение. */
export const TEAM_CHAT_MENTION_LIMIT = 20;

export function findMentionTrigger(text: string, caret: number): TextTrigger | null {
  return findTextTrigger(text, caret, "@");
}

/** Тот же поиск по имени, что в остальных списках с вводом (`search-match`); пустой запрос — первые по порядку. */
export function mentionCandidates(participants: readonly TeamChatParticipant[], query: string): TeamChatParticipant[] {
  return rankBySearch(participants, query, (person) => [person.displayName]).slice(0, TEAM_CHAT_MENTION_MENU_LIMIT);
}

/**
 * Имя в тексте — короткое, а когда оно у двоих одно («Айдай Примерова» и «Айдай Петрова» — обе «Айдай П.»), полное:
 * иначе по тексту не видно, кому уйдёт уведомление, и стёртое имя одного держалось бы за имя другого.
 */
export function mentionToken(person: TeamChatParticipant, participants: readonly TeamChatParticipant[]): string {
  const short = shortPersonName(person.displayName);
  const shared = participants.some((other) => other.membershipId !== person.membershipId && shortPersonName(other.displayName) === short);
  return `@${shared ? person.displayName.trim() : short}`;
}

/** «@запрос» заменяется на «@Имя Ф. »; курсор встаёт после пробела (перед переводом строки — сразу после имени). */
export function insertMention(
  value: string, trigger: TextTrigger, person: TeamChatParticipant, participants: readonly TeamChatParticipant[],
): { value: string; caret: number } {
  const token = mentionToken(person, participants);
  const rest = value.slice(trigger.end);
  const inserted = /^\s/u.test(rest) ? token : `${token} `;
  return { value: value.slice(0, trigger.start) + inserted + rest, caret: trigger.start + token.length + (rest.startsWith("\n") ? 0 : 1) };
}

/** Есть ли в тексте именно это имя: не часть слова и не начало имени другого человека («@Санжар» в «@Санжар Э.»). */
function hasToken(text: string, token: string, tokens: readonly string[]): boolean {
  for (let at = text.indexOf(token); at >= 0; at = text.indexOf(token, at + 1)) {
    if (/[\p{L}\p{N}]/u.test(text.charAt(at + token.length))) continue;
    if (!tokens.some((other) => other.length > token.length && other.startsWith(token) && text.startsWith(other, at))) return true;
  }
  return false;
}

/**
 * Упоминания следуют за именем в тексте. Стёрли «@Имя» — упоминание снимается: иначе человек получил бы уведомление,
 * которого в сообщении не видно. Имя вернулось (вырезали и вставили, отменили правку) — возвращается. Отмеченные только
 * кнопкой «@» (имени в тексте не было) не трогаем. `erased` — кто снят так в этом черновике.
 */
export function syncMentions(
  mentions: string[], erased: readonly string[], participants: readonly TeamChatParticipant[], previous: string, next: string,
): { mentions: string[]; erased: string[] } {
  const tokens = participants.map((person) => mentionToken(person, participants));
  const named = (id: string, text: string) => {
    const index = participants.findIndex((person) => person.membershipId === id);
    return index >= 0 && hasToken(text, tokens[index], tokens);
  };
  const dropped = mentions.filter((id) => named(id, previous) && !named(id, next));
  const returned = erased.filter((id) => !mentions.includes(id) && named(id, next));
  return {
    mentions: dropped.length || returned.length
      ? [...mentions.filter((id) => !dropped.includes(id)), ...returned].slice(0, TEAM_CHAT_MENTION_LIMIT)
      : mentions,
    erased: [...new Set([...erased.filter((id) => !returned.includes(id)), ...dropped])],
  };
}
