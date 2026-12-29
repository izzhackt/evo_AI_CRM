"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

import { Icon } from "@/components/icons";
import { AttachmentChip } from "./quick-replies/AttachmentChip";
import { QuickReplyMenu } from "./quick-replies/QuickReplyMenu";
import { useQuickReplies } from "./quick-replies/useQuickReplies";
import {
  INSTAGRAM_CHAT_COUNTER_FROM,
  INSTAGRAM_CHAT_TEXT_LIMIT,
  WHATSAPP_CHAT_COUNTER_FROM,
  WHATSAPP_CHAT_TEXT_LIMIT,
  chatTextLength,
  withAttachments,
  type ChatAttachment,
} from "@/lib/v3/whatsapp-chat";

/** Восемь строк поля: дальше оно прокручивается само. */
const MAX_LINES = 8;
const NO_FILES: readonly ChatAttachment[] = [];

/**
 * Поле ответа чата WhatsApp (решение владельца 06.10.2026). Как у
 * «Командного чата»: одна рамка, поле растёт до восьми строк,
 * справа круглая «Отправить» — единственная сплошная красная кнопка страницы.
 *
 * Клавиши: мышь и клавиатура — Enter или Ctrl/⌘+Enter отправляют, Shift+Enter
 * — новая строка; на сенсорном экране Enter — новая строка (отправка —
 * кнопкой). Набор через IME (`isComposing`, 229) не отправляет. Подсказок о клавишах
 * нет (тихий интерфейс, 18.09.2026).
 *
 * Файлы из «/» только прикладываются над полем: уходят по нажатию «Отправить» или вторым Enter, по одному сообщению на файл.
 */
export function InboxComposer({
  fieldId,
  value,
  onChange,
  files = NO_FILES,
  onFilesChange,
  onSend,
  blocked,
  textareaRef,
  aiAdded = false,
  disabled = false,
  aiSlotRef,
  noteToggle,
  stackNarrow = false,
  instagram = false,
  children,
}: Readonly<{
  fieldId: string;
  value: string;
  onChange: (value: string) => void;
  /** Приложенные файлы из быстрых ответов. */
  files?: readonly ChatAttachment[];
  onFilesChange?: (files: readonly ChatAttachment[]) => void;
  onSend: () => void;
  /** Три сообщения уже в пути: новое ждёт, текст остаётся в поле. */
  blocked: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Окно ИИ только что добавило текст: рамка поля на 380 мс подкрашивается (ai-agent.css). */
  aiAdded?: boolean;
  /** Отправлять нельзя (WhatsApp требует проверки): поле и «Отправить» выключены, текст черновика остаётся. */
  disabled?: boolean;
  /** Место слева от поля для кнопки «Помочь с ответом» (её рисует окно ИИ через портал); без него места нет. */
  aiSlotRef?: (element: HTMLSpanElement | null) => void;
  /** «Заметка» слева от поля (есть только у лида); на карточке лида с ней и «Задача». */
  noteToggle?: React.ReactNode;
  /** Узкий чат (телефон): поле занимает строку, кнопки — строкой под ним. */
  stackNarrow?: boolean;
  /** Чат Instagram: не длиннее 1000 знаков и без PDF. */
  instagram?: boolean;
  /** Строки под полем: отказ, предупреждение канала. */
  children?: React.ReactNode;
}>) {
  const composing = useRef(false);
  // «/» открывает быстрые ответы из «Базы знаний» (решение владельца 11.12.2026); текст только вставляется в поле.
  const quick = useQuickReplies({
    value, onChange, textareaRef, disabled, textOnly: instagram,
    onPickFiles: (picked, pack) => onFilesChange?.(withAttachments(files, picked.map((file) => ({ nodeId: file.id, title: file.name, pack })))),
  });
  const length = chatTextLength(value);
  const limit = instagram ? INSTAGRAM_CHAT_TEXT_LIMIT : WHATSAPP_CHAT_TEXT_LIMIT;
  const counterFrom = instagram ? INSTAGRAM_CHAT_COUNTER_FROM : WHATSAPP_CHAT_COUNTER_FROM;
  const tooLong = length > limit;
  const empty = value.trim().length === 0;
  const canSend = !disabled && (!empty || files.length > 0) && !tooLong && !blocked;

  // Поле растёт с текстом до восьми строк.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    const style = getComputedStyle(field);
    const line = parseFloat(style.lineHeight) || 24;
    const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    field.style.height = "auto";
    const next = Math.min(field.scrollHeight, line * MAX_LINES + chrome);
    field.style.height = `${next}px`;
    field.style.overflowY = field.scrollHeight > next ? "auto" : "hidden";
  }, [value, textareaRef]);

  return (
    <form
      className="v3-inbox-composer relative shrink-0 border-t border-border bg-surface px-3 pb-3 pt-2.5 @2xl:px-4"
      aria-label="Ответ клиенту"
      data-testid="v3-inbox-composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      {children}
      {quick.open ? <QuickReplyMenu listId={quick.listId} items={quick.items} activeIndex={quick.activeIndex} message={quick.message} onPick={quick.pick} onHover={quick.hover} /> : null}
      {files.length > 0 ? (
        <div className="max-h-[min(12rem,30dvh)] overflow-y-auto">
          {files.map((file) => (
            <AttachmentChip key={file.nodeId} title={file.title}
              onRemove={() => { onFilesChange?.(files.filter((other) => other.nodeId !== file.nodeId)); textareaRef.current?.focus(); }} />
          ))}
        </div>
      ) : null}
      {/* Фокус поля рисует рамка (одна полоса фокуса мира вокруг всего поля), а не сам textarea внутри неё. */}
      {/* Контейнер только с `stackNarrow`: иначе `@`-запросы кнопок внутри (окно ИИ) сменили бы опору. */}
      <div className={stackNarrow ? "@container/composer" : undefined}>
      <div
        data-ai-added={aiAdded || undefined}
        className={`flex items-end gap-1 rounded-card border border-border bg-surface p-1 focus-within:border-control-edge has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus-ring${stackNarrow ? " @max-md/composer:flex-wrap" : ""}`}>
        {aiSlotRef ? <span ref={aiSlotRef} className="flex shrink-0" /> : null}
        {noteToggle}
        <label className="sr-only" htmlFor={fieldId}>Сообщение клиенту</label>
        <textarea
          id={fieldId}
          ref={textareaRef}
          value={value}
          rows={1}
          disabled={disabled}
          placeholder="Сообщение…"
          aria-invalid={tooLong || undefined}
          aria-describedby={tooLong || length >= counterFrom ? `${fieldId}-count` : undefined}
          data-composer-input=""
          {...quick.fieldProps}
          className={`min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 t-body text-fg outline-none placeholder:text-fg-3 disabled:cursor-not-allowed disabled:text-fg-3${stackNarrow ? " @max-md/composer:order-first @max-md/composer:basis-full" : ""}`}
          onChange={(event) => { onChange(event.target.value); quick.syncCaret(event.target.selectionStart); }}
          onSelect={(event) => quick.syncCaret(event.currentTarget.selectionStart)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            const native = event.nativeEvent;
            if (native.isComposing || composing.current || event.keyCode === 229) return;
            if (quick.onKeyDown(event)) { event.preventDefault(); return; }
            if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
            const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
            if (coarse && !event.ctrlKey && !event.metaKey) return;
            // Удержанный Enter не отправляет; при приложенных файлах и открытом «/» без строк («Ничего не найдено», загрузка) — тоже.
            const blocked = event.repeat || (files.length > 0 && quick.open && quick.items.length === 0);
            event.preventDefault();
            if (canSend && !blocked) onSend();
          }}
        />
        <button
          type="submit"
          disabled={!canSend}
          aria-label="Отправить"
          className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent hover:bg-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-3${stackNarrow ? " @max-md/composer:ms-auto" : ""}`}
          data-testid="v3-inbox-send"
        >
          <Icon name="send" size={20} className="shrink-0" />
        </button>
      </div>
      </div>
      {tooLong || length >= counterFrom ? (
        <p id={`${fieldId}-count`} className={`mt-1 text-end t-meta tabular-nums ${tooLong ? "text-danger" : "text-fg-3"}`} role={tooLong ? "alert" : undefined}>
          {tooLong ? `Сократите до ${limit} знаков: сейчас ${length}` : `${length} из ${limit}`}
        </p>
      ) : null}
    </form>
  );
}
