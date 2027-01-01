"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import type { TeamChatParticipant } from "@/lib/platform-team-chat";
import { findMentionTrigger, insertMention, mentionCandidates } from "@/lib/team-chat-mentions";

import { mentionOptionId } from "./TeamChatMentionMenu";

/** Состояние «@» в поле командного чата: открыт ли список, кто в нём выбран и что встаёт в поле. */
export function useTeamChatMentions({ value, participants, disabled, textareaRef, onPick }: Readonly<{
  value: string; participants: readonly TeamChatParticipant[]; disabled: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Новый текст поля и человек, которого надо добавить в упоминания. */
  onPick: (body: string, membershipId: string) => void;
}>) {
  const listId = `${useId()}-mentions`;
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [cursor, setCursor] = useState({ query: "", index: 0 });
  const pendingCaret = useRef<number | null>(null);
  const trigger = useMemo(() => (disabled ? null : findMentionTrigger(value, caret)), [disabled, value, caret]);
  const items = useMemo(
    () => (trigger && trigger.start !== dismissed ? mentionCandidates(participants, trigger.query) : []),
    [trigger, dismissed, participants],
  );
  // Без совпадений списка нет, и Enter отправляет сообщение как обычно.
  const open = items.length > 0;
  const activeIndex = trigger && cursor.query === trigger.query ? Math.min(cursor.index, Math.max(items.length - 1, 0)) : 0;

  // «Esc» действует, пока «@» тот же: когда его стёрли, новый «@» снова открывает список.
  const [hadTrigger, setHadTrigger] = useState(false);
  if ((trigger !== null) !== hadTrigger) {
    setHadTrigger(trigger !== null);
    if (trigger === null) setDismissed(null);
  }
  // После вставки курсор встаёт за имя: поле управляемое, ставим его, когда значение уже в поле.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (pendingCaret.current === null || !field) return;
    field.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  }, [value, textareaRef]);

  function pick(person: TeamChatParticipant) {
    if (!trigger) return;
    const next = insertMention(value, trigger, person, participants);
    // Перед переводом строки курсор стоит вплотную к имени из одного слова: «@» закрываем, иначе Enter снова
    // выбирал бы имя вместо отправки.
    setDismissed(trigger.start);
    // Имя уже набрано целиком — текст не меняется и эффект ниже не сработает: курсор ставим сразу.
    if (next.value === value) textareaRef.current?.setSelectionRange(next.caret, next.caret);
    else pendingCaret.current = next.caret;
    setCaret(next.caret);
    onPick(next.value, person.membershipId);
    textareaRef.current?.focus();
  }
  const dismiss = () => { if (trigger) setDismissed(trigger.start); };

  /** Клавиши списка; `true` — клавиша использована, поле её не обрабатывает (Enter не отправляет). */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!open || !trigger) return false;
    const move = (index: number) => setCursor({ query: trigger.query, index: (index + items.length) % items.length });
    if (event.key === "Escape") dismiss();
    else if (event.key === "ArrowDown") move(activeIndex + 1);
    else if (event.key === "ArrowUp") move(activeIndex - 1);
    else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) pick(items[activeIndex]);
    else return false;
    return true;
  }

  return {
    open, listId, items, activeIndex, pick, dismiss, onKeyDown,
    hover: (index: number) => trigger && setCursor({ query: trigger.query, index }),
    syncCaret: setCaret,
    fieldProps: {
      "aria-controls": open ? listId : undefined,
      "aria-activedescendant": open ? mentionOptionId(listId, activeIndex) : undefined,
    },
  };
}
