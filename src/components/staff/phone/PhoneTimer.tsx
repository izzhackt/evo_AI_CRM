"use client";

import { useEffect, useState } from "react";

import { phoneDuration } from "@/lib/v3/phone";

/** Счётчик разговора по часам сервера; читалке не диктуется каждую секунду. */
export function PhoneTimer({ since, offsetMs }: Readonly<{ since: string; offsetMs: number }>) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);
  if (now === null) return null;
  return <span aria-hidden="true" className="tabular-nums">{phoneDuration((now + offsetMs - Date.parse(since)) / 1_000)}</span>;
}
