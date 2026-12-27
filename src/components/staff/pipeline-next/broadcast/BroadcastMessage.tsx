"use client";

import { useEffect, useRef } from "react";

import { QuickReplyMenu } from "@/components/staff/inbox/quick-replies/QuickReplyMenu";
import { useQuickReplies } from "@/components/staff/inbox/quick-replies/useQuickReplies";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FUNNEL_BROADCAST_TEXT_LIMIT, normalizeFunnelBroadcastText } from "@/lib/v3/funnel-broadcast-contract";

import { useBroadcast } from "./broadcast-context";
import { BROADCAST_TEXT_ID } from "./useBroadcastSend";

/** Список «/» под полем: над ним в панели мало места, и он обрезался бы краем. */
const MENU_BELOW = "relative [&>[data-testid=v3-inbox-quick-replies]]:top-full [&>[data-testid=v3-inbox-quick-replies]]:bottom-auto [&>[data-testid=v3-inbox-quick-replies]]:mt-1";
/** Табуляции и прочие служебные знаки из вставленного текста путь отправки не принимает. */
const clean = (value: string) => value.replace(/\t/gu, " ").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, "");

/** «Сообщение»: свой текст или быстрый ответ по «/» и как его увидит клиент. */
export function BroadcastMessage({ onMenuChange }: Readonly<{ onMenuChange: (open: boolean) => void }>) {
  const broadcast = useBroadcast();
  const field = useRef<HTMLTextAreaElement>(null);
  const text = broadcast?.picks.text ?? "";
  const setText = (value: string) => broadcast?.picks.setText(value);
  // Текст быстрого ответа чистится так же, как набранный: табуляция из документа не должна отменить отправку.
  const quick = useQuickReplies({ value: text, onChange: (value) => setText(clean(value)), textareaRef: field, disabled: false, textOnly: true });
  useEffect(() => { onMenuChange(quick.open); }, [quick.open, onMenuChange]);
  if (!broadcast) return null;
  const preview = normalizeFunnelBroadcastText(text);

  /** Кнопка ставит «/» там, где курсор, — список открывается так же, как с клавиатуры. */
  const openReplies = () => {
    const area = field.current;
    const at = area?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const slash = before === "" || /\s$/u.test(before) ? "/" : " /";
    const caret = at + slash.length;
    setText(before + slash + text.slice(at));
    quick.syncCaret(caret);
    // Фокус сразу, чтобы Esc и стрелки шли в поле; курсор — когда новое значение уже в нём.
    area?.focus();
    requestAnimationFrame(() => area?.setSelectionRange(caret, caret));
  };

  return (
    <section className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={BROADCAST_TEXT_ID} className="t-item text-fg">Сообщение</label>
        <Button type="button" variant="outline" onClick={openReplies}>/ Быстрые ответы</Button>
      </div>
      <div className={MENU_BELOW}>
        <Textarea id={BROADCAST_TEXT_ID} ref={field} rows={5} value={text} maxLength={FUNNEL_BROADCAST_TEXT_LIMIT} {...quick.fieldProps}
          placeholder="Напишите «/», чтобы выбрать быстрый ответ"
          onChange={(event) => { setText(clean(event.target.value)); quick.syncCaret(event.target.selectionStart); }}
          onSelect={(event) => quick.syncCaret(event.currentTarget.selectionStart)}
          onKeyDown={(event) => { if (!event.nativeEvent.isComposing && quick.onKeyDown(event)) event.preventDefault(); }} />
        {quick.open ? <QuickReplyMenu listId={quick.listId} items={quick.items} activeIndex={quick.activeIndex} message={quick.message} onPick={quick.pick} onHover={quick.hover} /> : null}
      </div>
      {text.length > FUNNEL_BROADCAST_TEXT_LIMIT - 500 ? <p className="t-meta tabular-nums text-fg-3">{text.length} из {FUNNEL_BROADCAST_TEXT_LIMIT}</p> : null}
      {preview && !quick.open ? (
        <div className="grid gap-1 pt-2">
          <p className="t-meta text-fg-3">Так увидит клиент</p>
          <div className="rounded-card bg-bg p-3">
            <p className="ms-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-ctl bg-accent-weak px-3 py-2 t-body [overflow-wrap:anywhere] text-fg">{preview}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
