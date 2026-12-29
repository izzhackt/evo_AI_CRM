"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Icon } from "@/components/icons";
import { PHONE_CALLS_URL, phoneDuration, phoneTitle, readRecentCalls, recentCallText, type RecentCall } from "@/lib/v3/phone";
import { chatDayKey, chatTime } from "@/lib/v3/whatsapp-chat";

import { leadDay } from "../profile/lead-work-view";
import { usePhone } from "./PhoneProvider";

function when(iso: string): string {
  const day = chatDayKey(iso);
  const today = chatDayKey(new Date().toISOString());
  return day === today ? chatTime(iso) : `${leadDay(day, today)} ${chatTime(iso)}`;
}

/** Последние звонки сотрудника за 30 дней. Пропущенный без перезвона — красным словом; «Позвонить» — тут же. */
export function PhoneRecent({ onDialed, onNavigate }: Readonly<{ onDialed: () => void; onNavigate: () => void }>) {
  const context = usePhone();
  const [calls, setCalls] = useState<readonly RecentCall[] | "failed" | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch(PHONE_CALLS_URL, { cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" } });
      const rows = response.ok ? readRecentCalls((await response.json() as { calls?: unknown }).calls) : null;
      setCalls(rows ?? "failed");
    } catch {
      setCalls("failed");
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);
  if (!context) return null;
  const { dialer, phone } = context;
  if (calls === null) return <p role="status" className="py-3 text-fg-2">Загружаем…</p>;
  if (calls === "failed") return (
    <p role="alert" className="py-3 text-fg-2">Звонки не загрузились.{" "}
      <button type="button" className="min-h-11 underline underline-offset-4 hover:text-fg" onClick={() => { setCalls(null); void load(); }}>Повторить</button>
    </p>
  );
  if (calls.length === 0) return <p className="py-3 text-fg-2">Звонков за 30 дней не было.</p>;
  return (
    <>
      {dialer.note ? <p role="alert" className="pb-2 text-fg">{dialer.note}</p> : null}
      <ul tabIndex={0} aria-label="Последние звонки" className="max-h-96 divide-y divide-border overflow-y-auto focus-visible:-outline-offset-2!">
        {calls.map((call) => (
          <li key={call.callId} className="flex min-h-14 items-center gap-2 py-1">
            <Icon name={call.direction === "in" ? "call-in" : "call-out"} size={16} className="shrink-0 text-fg-3" />
            <span className="min-w-0 flex-1">
              {call.contact.leadId
                ? <Link href={`/profile?id=${call.contact.leadId}`} onClick={onNavigate} className="block truncate t-label text-fg underline underline-offset-4">{phoneTitle(call)}</Link>
                : <span className="block truncate t-label tabular-nums text-fg">{phoneTitle(call)}</span>}
              <span className="block t-meta text-fg-2">
                <span className={call.open ? "text-danger" : undefined}>{recentCallText(call)}</span>
                {call.kind === "talked" && call.talkSeconds ? <span className="tabular-nums"> · {phoneDuration(call.talkSeconds)}</span> : null}
              </span>
            </span>
            <time dateTime={call.startedAt} className="shrink-0 t-meta tabular-nums text-fg-3">{when(call.startedAt)}</time>
            {call.phone ? (
              <button type="button" disabled={dialer.pending || !phone.canDial} aria-label={`Позвонить: ${phoneTitle(call)}`} title="Позвонить"
                onClick={async () => { if (await dialer.dial({ phone: call.phone! })) onDialed(); }}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-fg-2 hover:bg-surface-2 hover:text-fg disabled:text-fg-3">
                <Icon name="phone" size={18} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
