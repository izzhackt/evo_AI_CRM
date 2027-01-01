"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { loadQuickRepliesAction } from "@/lib/v3/inbox-quick-replies-actions";
import {
  applyQuickReply,
  filterQuickReplies,
  findSlashTrigger,
  type QuickReply,
} from "@/lib/v3/quick-replies";
import { cachedQuickReplies, QUICK_REPLIES_TTL_MS, rememberQuickReplies } from "@/lib/v3/quick-replies-cache";
import { quickReplyOptionId } from "./QuickReplyMenu";

/** Откуда читать список: серверное действие своей страницы. */
export type QuickRepliesLoader = () => Promise<QuickReply[]>;

type Load = Readonly<{ state: "idle" | "failed" } | { state: "ready"; at: number; replies: readonly QuickReply[] }>;

const NONE: readonly QuickReply[] = [];

/**
 * Состояние «/» в поле ответа: где курсор, какие ответы подходят, какая строка выбрана и что вставить.
 * Список читается сервером при первом «/» (`loadQuickRepliesAction`), а не с каждой страницей чата.
 */
export function useQuickReplies({ value, onChange, textareaRef, disabled, loader = loadQuickRepliesAction, quiet = false, textOnly = false, onPickFiles }: Readonly<{
  value: string;
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  /** По умолчанию — список для «WhatsApp»; «Переписка» передаёт своё действие. */
  loader?: QuickRepliesLoader;
  /** Отказ в чтении и пустая папка — без списка и без подсказок: поле остаётся обычным (для тех, кто папку не правит). */
  quiet?: boolean;
  /** Выбран пакет с файлами: они прикладываются (только поле WhatsApp — файлы есть лишь у него). */
  onPickFiles?: (files: NonNullable<QuickReply["files"]>, pack: string) => void;
  /** Только тексты: в чат Instagram файлы и ссылки не уходят. */
  textOnly?: boolean;
}>) {
  const listId = `${useId()}-quick-replies`;
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [load, setLoad] = useState<Load>(() => {
    const cached = cachedQuickReplies(loader);
    return cached && Date.now() - cached.at < QUICK_REPLIES_TTL_MS ? { state: "ready", ...cached } : { state: "idle" };
  });
  const [cursor, setCursor] = useState<{ query: string; index: number }>({ query: "", index: 0 });
  const pendingCaret = useRef<number | null>(null);

  const trigger = useMemo(() => (disabled ? null : findSlashTrigger(value, caret)), [disabled, value, caret]);
  const wanted = trigger !== null && trigger.start !== dismissed;
  const loaded = load.state === "ready" ? load.replies : NONE;
  const replies = useMemo(() => (textOnly
    ? loaded.filter((reply) => reply.body.trim() !== "").map(({ id, title, body }) => ({ id, title, body }))
    : loaded), [loaded, textOnly]);
  const open = wanted && !(quiet && (load.state === "failed" || (load.state === "ready" && replies.length === 0)));
  const items = useMemo(() => (open && trigger ? filterQuickReplies(replies, trigger.query) : []), [open, trigger, replies]);
  const activeIndex = trigger && cursor.query === trigger.query ? Math.min(cursor.index, Math.max(items.length - 1, 0)) : 0;

  // «Esc» действует, пока «/» тот же: когда его стёрли, список снова открывается на новом «/».
  const [hadTrigger, setHadTrigger] = useState(false);
  if ((trigger !== null) !== hadTrigger) {
    setHadTrigger(trigger !== null);
    if (trigger === null) setDismissed(null);
  }

  useEffect(() => {
    if (!wanted || load.state === "failed") return;
    // Общий список мог обновить помощник: свой сравнивается с ним, а не живёт по его времени.
    const cached = cachedQuickReplies(loader);
    const fresh = cached && Date.now() - cached.at < QUICK_REPLIES_TTL_MS ? cached : null;
    if (load.state === "ready" && (fresh ? load.at === fresh.at : Date.now() - load.at < QUICK_REPLIES_TTL_MS)) return;
    let current = true;
    (fresh ? Promise.resolve(fresh) : loader().then((list) => rememberQuickReplies(loader, list))).then(
      (list) => { if (current) setLoad({ state: "ready", ...list }); },
      () => { if (current) setLoad((previous) => (previous.state === "ready" ? previous : { state: "failed" })); },
    );
    return () => { current = false; };
  }, [wanted, load, loader]);

  // После вставки курсор встаёт за текст: поле управляемое, поэтому ставим его, когда значение уже в поле.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (pendingCaret.current === null || !field) return;
    field.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  }, [value, textareaRef]);

  const pick = useCallback((reply: QuickReply) => {
    if (!trigger) return;
    const next = applyQuickReply(value, trigger, reply);
    pendingCaret.current = next.caret;
    setCaret(next.caret);
    // «/» внутри вставленного текста не открывает список заново.
    setDismissed(findSlashTrigger(next.value, next.caret)?.start ?? null);
    onChange(next.value);
    if (reply.files?.length) onPickFiles?.(reply.files, reply.title);
    textareaRef.current?.focus();
  }, [onChange, onPickFiles, textareaRef, trigger, value]);

  /** Клавиши списка; `true` — клавиша использована, поле её не обрабатывает (Enter не отправляет). */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !trigger) return false;
    if (event.key === "Escape") { setDismissed(trigger.start); return true; }
    if (items.length === 0) return false;
    const move = (index: number) => setCursor({ query: trigger.query, index: (index + items.length) % items.length });
    if (event.key === "ArrowDown") move(activeIndex + 1);
    else if (event.key === "ArrowUp") move(activeIndex - 1);
    else if ((event.key === "Enter" && !event.shiftKey) || (event.key === "Tab" && !event.shiftKey)) pick(items[activeIndex]);
    else return false;
    return true;
  };

  const message = !open ? null
    : load.state === "idle" ? "Загружаем быстрые ответы…"
    : load.state === "failed" ? "Не удалось загрузить быстрые ответы. Наберите «/» ещё раз."
    : replies.length === 0 ? "Пока пусто — добавьте в разделе «Быстрые ответы»"
    : items.length === 0 ? "Ничего не найдено" : null;

  return {
    open, listId, items, activeIndex, message, pick, onKeyDown,
    hover: (index: number) => trigger && setCursor({ query: trigger.query, index }),
    syncCaret: setCaret,
    // `role="combobox"` на textarea запрещён (axe: aria-allowed-role), поэтому поле остаётся полем: список связан с ним
    // через `aria-controls`, а выбранную строку объявляет живая область списка.
    fieldProps: {
      "aria-controls": open && items.length > 0 ? listId : undefined,
      "aria-activedescendant": open && items.length > 0 ? quickReplyOptionId(listId, activeIndex) : undefined,
    },
  };
}
