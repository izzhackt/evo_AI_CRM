"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isStaleDeployment, noteServerRelease } from "@/lib/stale-deployment";
import { PHONE_STATE_URL, phonePollDelay, readPhoneStateBody, type PhoneState } from "@/lib/v3/phone";

const TIMEOUT_MS = 10_000;

/**
 * Опрос телефона (тот же приём, что `useInboxPulse`): частота — `phonePollDelay`, один запрос за раз. Вошедший без телефона
 * его не запускает. Останавливается насовсем, когда телефон выключили, право сняли, вышла новая версия или вкладка закрылась;
 * возврат на вкладку и сеть спрашивают сразу. `offsetMs` — разница часов сервера и компьютера для счётчика разговора.
 */
export function usePhonePoll(initial: PhoneState | null): Readonly<{ phone: PhoneState | null; offsetMs: number; refresh: () => void }> {
  const [phone, setPhone] = useState(initial);
  const [offsetMs, setOffsetMs] = useState(0);
  const enabled = initial !== null;
  const active = useRef(false);
  const ask = useRef<() => void>(() => {});
  useEffect(() => { active.current = phone !== null && (phone.dial !== null || phone.calls.some((call) => call.phase !== "ended")); }, [phone]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let running = false;
    let again = false;
    let failures = 0;
    const visible = () => document.visibilityState === "visible";
    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (!stopped && !isStaleDeployment()) timer = setTimeout(poll, phonePollDelay({ visible: visible(), active: active.current, failures }));
    };
    async function poll() {
      if (stopped || isStaleDeployment()) return;
      if (running) { again = true; return; }
      running = true;
      try {
        const response = await fetch(PHONE_STATE_URL, {
          cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // Выход, снятое право и выключенный телефон не чинятся повтором: дальше только перезагрузка страницы.
        if (response.status === 401 || response.status === 403 || response.status === 404) { stopped = true; setPhone(null); return; }
        if (!response.ok) throw new Error("phone_unavailable");
        const body = await response.json() as { release?: unknown; now?: unknown; phone?: unknown };
        if (stopped) return;
        failures = 0;
        noteServerRelease(typeof body.release === "string" ? body.release : null);
        if (typeof body.now === "string" && Number.isFinite(Date.parse(body.now))) setOffsetMs(Date.parse(body.now) - Date.now());
        const next = readPhoneStateBody(body.phone);
        setPhone(next);
        if (next === null) stopped = true;
      } catch {
        // Прежнее состояние не держим: после сбоя неизвестно, идёт ли звонок, а окно «звонит» без связи было бы неправдой.
        failures += 1;
        if (failures >= 3) setPhone((value) => value && { ...value, calls: [], dial: null });
      } finally {
        running = false;
        if (again) { again = false; void poll(); } else schedule();
      }
    }
    const now = () => { if (timer) clearTimeout(timer); void poll(); };
    const wake = () => { if (visible()) now(); else schedule(); };
    ask.current = now;
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", now);
    schedule();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", now);
    };
  }, [enabled]);

  return { phone, offsetMs, refresh: useCallback(() => ask.current(), []) };
}
