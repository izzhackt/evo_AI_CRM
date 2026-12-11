"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { searchTeamChatMessagesAction } from "@/lib/platform-team-chat-actions";
import { TEAM_CHAT_LABELS, type TeamChatChannelKey } from "@/lib/platform-team-chat";
import { teamChatSearchQuery, type TeamChatSearchHit } from "@/lib/platform-team-chat-search";
import { noteStaleDeployment } from "@/lib/stale-deployment";
import { chatDayLabel } from "@/lib/v3/whatsapp-chat";
import styles from "./team-chat.module.css";

type SearchState = { term: string; status: "loading" | "ready" | "error"; hits: readonly TeamChatSearchHit[] };

/** Найденное — в `<mark>` (нейтральная подложка «выбрано», жирный): и в поиске по каналу, и в поиске по всем каналам. */
export function SearchText({ text, term }: { text: string; term: string }) {
  const parts: React.ReactNode[] = [];
  const lower = text.toLocaleLowerCase("ru-RU"), needle = term.toLocaleLowerCase("ru-RU");
  let offset = 0, found = needle ? lower.indexOf(needle) : -1;
  while (found >= 0) {
    parts.push(text.slice(offset, found), <mark key={found}>{text.slice(found, found + term.length)}</mark>);
    offset = found + term.length; found = lower.indexOf(needle, offset);
  }
  parts.push(text.slice(offset));
  return parts;
}

/**
 * Поиск по тексту сообщений во всех каналах, которые сотрудник читает (миграция 434): поле над списком каналов; пока в нём 3 знака и
 * больше, вместо каналов — «Найдено в сообщениях». Совпадение в открытом канале открывается на месте (лента прокручивается к сообщению
 * и подсвечивает его), в другом канале — ссылкой `/team-chat?channel=…&message=…`: страница читает ленту вокруг сообщения.
 */
export function TeamChatSearch({ channel, disabled, onOpenHere, children }: {
  channel: TeamChatChannelKey; disabled: boolean; onOpenHere: (messageId: string) => void; children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const term = disabled ? null : teamChatSearchQuery(query);
  // Ответ принадлежит запросу, который его вызвал; чужой (старый) запрос на экране не показывается.
  const current = term !== null && state?.term === term ? state : null;
  useEffect(() => {
    if (term === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchTeamChatMessagesAction({ query: term }).then((result) => {
        if (!cancelled) setState({ term, status: result.status === "ready" ? "ready" : "error", hits: result.status === "ready" ? result.hits : [] });
      }, (cause) => {
        noteStaleDeployment(cause);
        if (!cancelled) setState({ term, status: "error", hits: [] });
      });
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [term, attempt]);
  const now = new Date().toISOString();
  return <>
    {disabled ? null : <div className={styles.searchBox} role="search">
      <label className={styles.srOnly} htmlFor="team-chat-all-search">Поиск по сообщениям</label>
      <input id="team-chat-all-search" type="search" placeholder="Поиск по сообщениям" value={query} maxLength={100} autoComplete="off"
        onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} />
    </div>}
    {term === null && query.trim().length > 0 && !disabled ? <p className={styles.searchHint}>Введите не меньше трёх знаков</p> : null}
    {term === null ? children : <section className={styles.searchResults} aria-label="Найдено в сообщениях" aria-busy={current === null}>
      <h2 className={`t-meta ${styles.searchTitle}`}>Найдено в сообщениях</h2>
      {current === null ? <p className={styles.searchHint} role="status">Ищем…</p> : null}
      {current?.status === "error" ? <div role="alert" className={styles.error}>
        <p>Поиск сейчас недоступен.</p>
        <button type="button" className={styles.textButton} onClick={() => { setState(null); setAttempt((value) => value + 1); }}>Повторить</button>
      </div> : null}
      {current?.status === "ready" && !current.hits.length ? <p className={styles.empty}>Ничего не найдено.</p> : null}
      <ul className={styles.hits}>
        {(current?.hits ?? []).map((hit) => <li key={hit.messageId}>
          <Link className={styles.hit} href={`/team-chat?channel=${hit.channel}&message=${hit.messageId}`}
            onClick={(event) => { if (hit.channel === channel) { event.preventDefault(); onOpenHere(hit.messageId); } }}>
            <span className={`t-meta ${styles.hitMeta}`}>
              <span>{TEAM_CHAT_LABELS[hit.channel]}</span>
              <span title={hit.authorName}>{hit.authorShortName}</span>
              <time dateTime={hit.createdAt}>{chatDayLabel(hit.createdAt, now)}</time>
            </span>
            <span className={`t-body-compact ${styles.hitSnippet}`}><SearchText text={hit.snippet} term={term} /></span>
          </Link>
        </li>)}
      </ul>
    </section>}
  </>;
}
