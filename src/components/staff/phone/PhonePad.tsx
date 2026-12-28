"use client";

import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { Input } from "@/components/ui/input";
import { searchCommandPaletteAction } from "@/lib/v3/command-palette-actions";
import type { PaletteRow } from "@/lib/v3/command-palette";
import { typedPhone } from "@/lib/v3/phone";
import { DIAL_ABOUT } from "@/lib/v3/telephony-dial";

import { QUEUE_CONFIRM } from "../queue/queue-buttons";
import { usePhone } from "./PhoneProvider";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "0"] as const;
const KEY = "inline-flex min-h-11 items-center justify-center rounded-ctl border border-border bg-surface t-item tabular-nums text-fg transition-colors hover:bg-surface-2 active:bg-accent-weak";
const SEARCH_DELAY_MS = 300;

type Found = Readonly<{ query: string; rows: readonly PaletteRow[]; failed: boolean }>;

/**
 * Набор: одно поле для номера и для имени. Похоже на номер — «Позвонить» набирает его; имя — под полем лиды из поиска CRM,
 * и звонок уходит по карточке (номер берёт база). Сетка клавиш — по блоку «Number Pad» (21st.dev, @bankkroll) на наших токенах.
 */
export function PhonePad({ onDialed }: Readonly<{ onDialed: () => void }>) {
  const context = usePhone();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const phone = typedPhone(value);
  const query = value.trim();
  const searches = phone === null && query.length >= 2 && /\p{L}/u.test(query);
  useEffect(() => {
    if (!searches) return;
    let current = true;
    const timer = setTimeout(() => {
      searchCommandPaletteAction(query).then(
        (result) => { if (current) setFound({ query, rows: result.leads.rows, failed: result.leads.status === "unavailable" }); },
        () => { if (current) setFound({ query, rows: [], failed: true }); },
      );
    }, SEARCH_DELAY_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [searches, query]);
  if (!context) return null;
  const { dialer, phone: state } = context;
  const locked = dialer.pending || !state.canDial;
  const call = async (target: Parameters<typeof dialer.dial>[0]) => { if (!locked && await dialer.dial(target)) onDialed(); };
  const press = (key: string) => { dialer.clear(); setValue((text) => `${/\p{L}/u.test(text) ? "" : text}${key}`.slice(0, 40)); field.current?.focus(); };
  const rows = searches && found?.query === query ? found : null;

  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (phone) void call({ phone }); }}>
      <div className="relative">
        <Input ref={field} aria-label="Номер или имя клиента" placeholder="Номер или имя клиента" autoComplete="off" spellCheck={false}
          maxLength={40} value={value} onChange={(event) => { dialer.clear(); setValue(event.currentTarget.value); }} className="pe-11 tabular-nums" />
        {value ? (
          <button type="button" aria-label="Стереть последний знак" onClick={() => { setValue((text) => text.slice(0, -1)); field.current?.focus(); }}
            className="absolute inset-y-0 end-0 inline-flex w-11 items-center justify-center rounded-ctl text-fg-2 hover:text-fg">
            <Icon name="delete" size={18} />
          </button>
        ) : null}
      </div>
      {searches ? (
        <div aria-live="polite" className="max-h-64 overflow-y-auto">
          {rows === null ? <p className="py-2 t-body-compact text-fg-2">Ищем…</p>
            : rows.failed ? <p className="py-2 t-body-compact text-danger">Поиск не ответил. Повторите.</p>
            : rows.rows.length === 0 ? <p className="py-2 t-body-compact text-fg-2">Лидов с таким именем нет.</p>
            : <ul className="divide-y divide-border">{rows.rows.map((row) => (
              <li key={row.id}>
                <button type="button" disabled={locked} onClick={() => void call({ leadId: leadOf(row) })}
                  className="flex min-h-11 w-full items-center gap-3 rounded-nav px-2 text-start t-body-compact text-fg hover:bg-surface-2 disabled:text-fg-3">
                  <span className="min-w-0 flex-1 truncate">{row.label}</span>
                  <span className="sr-only">позвонить</span><Icon name="phone" size={16} className="shrink-0 text-fg-2" />
                </button>
              </li>
            ))}</ul>}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Клавиши набора">
          {KEYS.map((key) => <button key={key} type="button" className={KEY} onClick={() => press(key)}>{key}</button>)}
        </div>
      )}
      <button type="submit" className={QUEUE_CONFIRM} disabled={locked || phone === null} title={DIAL_ABOUT}>
        <Icon name="phone" size={18} className="shrink-0" />{dialer.pending ? "Звоним…" : "Позвонить"}
      </button>
      {!state.canDial ? <p className="t-body-compact text-fg-2">Исходящие звонки из CRM сейчас выключены.</p> : null}
      {dialer.note ? <p role="alert" className="t-body-compact text-fg">{dialer.note}</p> : null}
    </form>
  );
}

/** Строка поиска ведёт в карточку лида; его идентификатор — параметр этого адреса. */
function leadOf(row: PaletteRow): string {
  return new URLSearchParams(row.href.split("?")[1] ?? "").get("id") ?? "";
}
