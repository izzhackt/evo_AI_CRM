"use client";

import { phoneStateText, phoneTitle, returnablePhoneCalls } from "@/lib/v3/phone";

import { usePhone } from "./PhoneProvider";

/** Звонки, чьё окно сотрудник скрыл, а дело не закончено: отсюда его возвращают. */
export function PhoneLive({ onShow }: Readonly<{ onShow: () => void }>) {
  const context = usePhone();
  if (!context) return null;
  const hidden = returnablePhoneCalls(context.phone.calls, context.shown);
  if (hidden.length === 0) return null;
  return (
    <ul className="divide-y divide-border border-b border-border pb-2">
      {hidden.map((call) => (
        <li key={call.callId} className="flex min-h-11 items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate t-label text-fg">{phoneTitle(call)}</span>
            <span className="block t-meta text-fg-2">{phoneStateText(call)}</span>
          </span>
          <button type="button" className="min-h-11 shrink-0 t-label text-fg-2 underline underline-offset-4 hover:text-fg"
            onClick={() => { context.show(call); onShow(); }}>Показать</button>
        </li>
      ))}
    </ul>
  );
}
