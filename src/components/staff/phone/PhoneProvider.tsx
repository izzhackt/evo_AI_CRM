"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { openPhoneCalls, phoneDismissKey, phoneTabTitle, visiblePhoneCalls, type PhoneCall, type PhoneState } from "@/lib/v3/phone";

import { usePhoneDial } from "./use-phone-dial";
import { usePhonePoll } from "./use-phone-poll";

export type PhonePanelPlace = Readonly<{ open: boolean; anchor: HTMLElement | null; pathname: string }>;

type PhoneContextValue = Readonly<{
  phone: PhoneState;
  /** Звонки, которые сотрудник не закрыл: их окна живут, даже если сейчас не видны, — набранная заметка не пропадёт. */
  open: readonly PhoneCall[];
  /** Звонки, чьё окно сейчас на экране. */
  shown: readonly PhoneCall[];
  offsetMs: number;
  canCreateLead: boolean;
  ownMembershipId: string;
  dialer: ReturnType<typeof usePhoneDial>;
  /** Панель набора: у какой кнопки меню стоит и на какой странице её открыли. */
  panel: PhonePanelPlace;
  setPanel: (panel: PhonePanelPlace) => void;
  refresh: () => void;
  hide: (call: PhoneCall) => void;
  show: (call: PhoneCall) => void;
}>;

const Context = createContext<PhoneContextValue | null>(null);
const STORE_KEY = "evo-phone-hidden";

/** null — у этого сотрудника телефона в CRM нет. */
export function usePhone(): PhoneContextValue | null {
  return useContext(Context);
}

function storedKeys(): readonly string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Состояние телефона для всей оболочки: строка «Телефон» в меню и окно звонка на любой странице читают его отсюда. */
export function PhoneProvider({ initial, canCreateLead, ownMembershipId, children }: Readonly<{
  initial: PhoneState | null; canCreateLead: boolean; ownMembershipId: string; children: ReactNode;
}>) {
  const { phone, offsetMs, refresh } = usePhonePoll(initial);
  const dialer = usePhoneDial(refresh);
  const [panel, setPanel] = useState<PhonePanelPlace>({ open: false, anchor: null, pathname: "" });
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  // Скрытое помнит вкладка: полная перезагрузка не возвращает закрытые окна. Читается после отрисовки — сервер его не знает.
  useEffect(() => {
    const keys = storedKeys();
    if (keys.length === 0) return;
    const frame = requestAnimationFrame(() => setHidden((value) => new Set([...value, ...keys])));
    return () => cancelAnimationFrame(frame);
  }, []);
  const calls = phone?.calls;
  const change = useCallback((call: PhoneCall, hide: boolean) => setHidden((value) => {
    const next = new Set(value);
    // Завершённый на экране один: закрыли его или вернули другой — прочие завершённые не выскакивают следом.
    if (call.phase === "ended") for (const other of calls ?? []) if (other.phase === "ended") next.add(phoneDismissKey(other));
    if (hide) next.add(phoneDismissKey(call)); else next.delete(phoneDismissKey(call));
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify([...next].slice(-40))); } catch { /* приватный режим */ }
    return next;
  }), [calls]);
  const hide = useCallback((call: PhoneCall) => change(call, true), [change]);
  const show = useCallback((call: PhoneCall) => change(call, false), [change]);

  const title = phone ? phoneTabTitle(phone.calls) : null;
  useEffect(() => {
    if (title === null) return;
    const before = document.title;
    document.title = title;
    return () => { if (document.title === title) document.title = before; };
  }, [title]);

  const value = useMemo(() => {
    if (!phone) return null;
    const open = openPhoneCalls(phone.calls, hidden);
    return { phone, open, shown: visiblePhoneCalls(open, phone.dial !== null), offsetMs, canCreateLead, ownMembershipId, dialer, panel, setPanel, refresh, hide, show };
  }, [phone, hidden, offsetMs, canCreateLead, ownMembershipId, dialer, panel, refresh, hide, show]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
